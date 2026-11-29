import { createClient } from 'npm:@supabase/supabase-js@2.99.2'

const maxBytes = 32 * 1024 * 1024
const allowedOrigin = Deno.env.get('WEB_BACKUP_ORIGIN')
const cronSecret = Deno.env.get('WEB_BACKUP_CRON_SECRET')
const server = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } })

function checked<T>(result: { data: T, error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message)
  return result.data
}

async function readBounded(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) throw new Error('备份数据超过 32 MB。')
      parts.push(value)
    }
    return await new Blob(parts as BlobPart[]).text()
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally { reader.releaseLock() }
}

async function save(owner: string, kind: 'daily' | 'before-import', day = '') {
  const records = checked(await server.rpc('web_backup_payload', { p_owner: owner }))
  const data = new Blob([JSON.stringify(records)], { type: 'application/json' })
  if (data.size > maxBytes) throw new Error('备份数据超过 32 MB。')
  const gz = await new Response(data.stream().pipeThrough(new CompressionStream('gzip'))).blob()
  const file = kind === 'daily' ? `backup_${day.replaceAll('-','')}.json.gz` : `before-import_${crypto.randomUUID()}.json.gz`
  const path = owner + '/' + file
  const bucket = server.storage.from('backups')
  checked(await bucket.upload(path, gz, { contentType: 'application/gzip', upsert: true }))
  checked(await server.from('web_backups').upsert({ user_id: owner, path, kind, bytes: gz.size }))
  const keep = kind === 'daily' ? 7 : 3
  const older = checked(await server.from('web_backups').select('path').eq('user_id', owner).eq('kind', kind)
    .order('created_at', { ascending: false }).order('path', { ascending: false }).range(keep, keep + 99)) ?? []
  if (older.length) {
    const paths = older.map(row => row.path)
    checked(await bucket.remove(paths))
    checked(await server.from('web_backups').delete().eq('user_id', owner).in('path', paths))
  }
}

Deno.serve(async request => {
  const origin = request.headers.get('origin')
  const cors = origin && allowedOrigin && origin === allowedOrigin ? { 'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' } : {}
  const json = (body: unknown, status = 200) => Response.json(body, {
    status, headers: { ...cors, 'Cache-Control': 'no-store' },
  })
  if (origin && origin !== allowedOrigin) return json({ message: '此站点未获授权。' },403)
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (request.method !== 'POST' || !request.body) return json({ message: '请求无效。' },405)
  const isCron = Boolean(cronSecret && request.headers.get('x-archive-cron') === cronSecret)
  let ownerId: string | undefined
  if (!isCron) {
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return json({ message: '请先登录。' },401)
    const identity = await server.auth.getUser(token)
    if (identity.error || !identity.data.user) return json({ message: '登录已过期。' },401)
    ownerId = identity.data.user.id
  }
  let body
  try { body = JSON.parse(await readBounded(request.body)) }
  catch { return json({ message: '备份请求无效或超过大小上限。' },400) }
  if (body?.action === 'daily') {
    if (!isCron) return json({ message: '未授权。' },403)
    const { owner, day } = body
    if (!/^[0-9a-f-]{36}$/i.test(owner) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return json({ message: '日期或账号无效。' },400)
    try {
      await save(owner,'daily',day)
      checked(await server.from('web_backup_jobs').update({ state: 'complete' }).eq('user_id',owner).eq('day',day))
      return json({ ok: true })
    } catch {
      await server.from('web_backup_jobs').update({ state: 'failed' }).eq('user_id',owner).eq('day',day)
      await server.from('web_backup_notices').upsert({ user_id: owner, day, dismissed: false })
      return json({ message: '每日备份失败。' },500)
    }
  }
  if (!ownerId) return json({ message: '请求无效。' },400)
  const owner = ownerId
  try {
    let input
    if (body?.action === 'restore') {
      const entry = checked(await server.from('web_backups').select('path').eq('user_id',owner).eq('path',String(body.path)).maybeSingle())
      if (!entry) return json({ message: '备份不存在。' },404)
      const blob = checked(await server.storage.from('backups').download(entry.path))
      if (!blob) throw new Error('备份不可读。')
      input = JSON.parse(await readBounded(blob.stream().pipeThrough(new DecompressionStream('gzip'))))
    } else if (body?.action === 'import') input = body.payload
    else return json({ message: '未知操作。' },400)
    if (input?.schema_version !== 1 || !input.tables || Array.isArray(input.tables)) {
      return json({ message: '版本不同，需先升级。' },400)
    }
    await save(owner,'before-import')
    const restored = checked(await server.rpc('merge_web_backup', { p_owner: owner, p_payload: input }))
    return json({ restored })
  } catch {
    return json({ message: '恢复未完成，请检查备份校验结果或网络后重试。' },409)
  }
})
