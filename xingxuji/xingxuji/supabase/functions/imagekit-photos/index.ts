import { createClient } from 'npm:@supabase/supabase-js@2.99.2'
import { buildImageUrl } from '../_shared/utils/buildImageUrl.js'

const privateKey = Deno.env.get('IMAGEKIT_PRIVATE_KEY') ?? ''
const publicKey = Deno.env.get('IMAGEKIT_PUBLIC_KEY') ?? ''
const endpoint = (Deno.env.get('IMAGEKIT_URL_ENDPOINT') ?? '').replace(/\/$/, '')
const enabled = Boolean(privateKey && publicKey && /^https:\/\/ik\.imagekit\.io\/[\w-]+$/.test(endpoint))
const cronSecret = Deno.env.get('IMAGEKIT_CLEANUP_SECRET')
const configuredMax = Number(Deno.env.get('IMAGEKIT_PHOTO_MAX_BYTES'))
const maxBytes = Number.isInteger(configuredMax) && configuredMax > 0 && configuredMax <= 25_000_000
  ? configuredMax : 10_000_000
const remoteTimeout = 8_000
function timedFetch(input: RequestInfo | URL, init?: RequestInit) {
  const caller = init?.signal ?? (input instanceof Request ? input.signal : undefined)
  const deadline = AbortSignal.timeout(remoteTimeout)
  return fetch(input, { ...init, signal: caller ? AbortSignal.any([caller, deadline]) : deadline })
}
const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { fetch: timedFetch },
})
const origins = new Set([
  'https://xingxuji.vercel.app', 'https://xingxuji.pages.dev', 'https://localhost', 'http://localhost',
  'capacitor://localhost', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost',
  ...(Deno.env.get('IMAGEKIT_ALLOWED_ORIGINS') ?? '').split(',').map(value => value.trim()).filter(Boolean),
])
const kinds = new Set(['avatar','book','exercise','movie','trip','social','contact','essay','diary','wish-cover','wish-log'])
const avatarMaxBytes = 100_000
const photoId = /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[a-f0-9]{4}-[a-f0-9]{12}$/
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const fileId = /^[A-Za-z0-9_-]{1,120}$/
const formats = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const
const assets = () => supabase.from('imagekit_record_assets')
const seconds = () => Math.floor(Date.now() / 1000)
const iso = (time: number) => new Date(time * 1000).toISOString()
const encoder = new TextEncoder()
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_')
const part = (value: object) => b64url(encoder.encode(JSON.stringify(value)))
const folderFor = (owner: string) => '/xingxuji-private/' + owner

type Asset = {
  id: string; user_id: string; kind: string; record_id: string; extension: string
  file_id: string | null; file_url: string | null; delete_attempts: number
  delete_after: string | null; deleted_at: string | null
}
const filename = (asset: Asset) => asset.id + '.' + asset.extension
const objectPath = (asset: Asset) => folderFor(asset.user_id) + '/' + filename(asset)

type ErrorCode = 'NETWORK' | 'AUTH' | 'SERVER' | 'BIZ' | 'TIMEOUT'
function errorCode(status: number): ErrorCode {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 504) return 'TIMEOUT'
  return status >= 500 ? 'SERVER' : 'BIZ'
}
class HttpError extends Error {
  constructor(public status: number, message: string, public code: ErrorCode = errorCode(status)) { super(message) }
}

function checked<T>(result: { data: T, error: unknown, status?: number }): T {
  if (result.error) {
    const details = result.error as { code?: string, message?: string }
    if (result.status === 504 || /TimeoutError/.test(details.message ?? '')) {
      throw new HttpError(504,'图片服务响应超时，请稍后重试。')
    }
    if (result.status === 0 || /Failed to fetch|NetworkError/i.test(details.message ?? '')) {
      throw new HttpError(503,'网络异常，暂时无法连接图片服务。','NETWORK')
    }
    if (result.status === 401 || result.status === 403) throw new HttpError(result.status,'图片服务权限校验失败。')
    if (/^(?:22|23)[0-9A-Z]{3}$/.test(details.code ?? '')) throw new HttpError(400,'图片记录无效，请重新选择。')
    throw new HttpError(503,'图片服务暂时不可用，请稍后重试。')
  }
  return result.data
}

async function hmac(hash: 'SHA-1' | 'SHA-256', value: string) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(privateKey), { name: 'HMAC', hash }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value)))
}

async function deliveryUrl(asset: Asset, original: boolean) {
  const imageUrl = buildImageUrl(endpoint + objectPath(asset), { width: asset.kind === 'avatar' ? 200 : 400, original, placement:'path' })
  const path = imageUrl.slice(endpoint.length + 1)
  const expire = seconds() + 900
  const hash = await hmac('SHA-1', path + expire)
  const signature = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('')
  return imageUrl + (imageUrl.includes('?') ? '&' : '?') + 'ik-t=' + expire + '&ik-s=' + signature
}

async function provider(path: string, method = 'GET') {
  const response = await timedFetch('https://api.imagekit.io/v1/files' + path, {
    method, headers: { Authorization: 'Basic ' + btoa(privateKey + ':') },
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('ImageKit 管理请求失败 ' + response.status)
  return method === 'DELETE' ? true : await response.json()
}

function validateFile(asset: Asset, file: Record<string, unknown>) {
  if (file.filePath !== objectPath(asset) || file.isPrivateFile !== true ||
      !fileId.test(String(file.fileId ?? '')) || file.fileType !== 'image' ||
      typeof file.size !== 'number' || file.size < 1 || file.size > (asset.kind === 'avatar' ? avatarMaxBytes : maxBytes)) {
    throw new HttpError(400, '上传的图片与当前档案不匹配。')
  }
  return { file_id: String(file.fileId), file_url: endpoint + objectPath(asset) }
}

async function findUploaded(asset: Asset) {
  const query = new URLSearchParams({ path: folderFor(asset.user_id), name: filename(asset), type: 'file', limit: '5' })
  const files = await provider('?' + query)
  return Array.isArray(files) ? files.find(file => file.filePath === objectPath(asset)) : null
}

async function finalize(asset: Asset, file: Record<string, unknown>) {
  const fields = validateFile(asset, file)
  const updated = checked(await assets().update(fields)
    .eq('id', asset.id).eq('user_id', asset.user_id).is('delete_after', null).is('deleted_at', null)
    .select('file_id,file_url').maybeSingle())
  if (!updated) throw new HttpError(409, '这张图片已移除。')
  return { fileId: updated.file_id, url: updated.file_url }
}

async function authorizeUpload(owner: string, request: Record<string, unknown>) {
  const { id, kind, recordId, mime, size } = request
  const extension = typeof mime === 'string' && Object.hasOwn(formats,mime) ? formats[mime as keyof typeof formats] : ''
  if (typeof id !== 'string' || !photoId.test(id) || typeof recordId !== 'string' || !uuid.test(recordId) ||
      typeof kind !== 'string' || !kinds.has(kind) || !extension || typeof size !== 'number' ||
      !Number.isInteger(size) || size < 1) throw new HttpError(400, '请选择 JPG、PNG 或 WebP 图片。')
  if (kind === 'avatar' && (recordId !== owner || extension !== 'webp')) throw new HttpError(400,'头像应为当前账号的 WebP 图片。')
  const limit = kind === 'avatar' ? avatarMaxBytes : maxBytes
  if (size > limit) throw new HttpError(413, '图片体积超出上限，请压缩后重新上传')
  let row = checked(await assets().select('*').eq('user_id', owner).eq('id', id).maybeSingle()) as Asset | null
  if (!row) {
    await assets().upsert({ id, user_id: owner, kind, record_id: recordId, extension },
      { ignoreDuplicates: true, onConflict: 'id' }).then(checked)
    row = checked(await assets().select('*').eq('user_id', owner).eq('id', id).maybeSingle()) as Asset | null
  }
  if (!row || row.kind !== kind || row.record_id !== recordId || row.extension !== extension ||
      row.delete_after || row.deleted_at) throw new HttpError(409, '上传记录不可用。')
  if (row.file_id) return { asset: { fileId: row.file_id, url: row.file_url } }
  if (request.recover === true) {
    const found = await findUploaded(row)
    if (found && fileId.test(found.fileId)) {
      const detail = await provider('/' + found.fileId + '/details')
      if (detail) return { asset: await finalize(row, detail) }
    }
  }
  const expire = seconds() + 600
  const signing = checked(await assets().update({ upload_until: iso(expire + 180) }).eq('id', id).eq('user_id', owner)
    .is('delete_after', null).is('deleted_at', null).select('id').maybeSingle())
  if (!signing) throw new HttpError(409, '这张图片已移除。')
  const fields = {
    fileName: filename(row), folder: folderFor(owner), isPrivateFile: 'true',
    useUniqueFileName: 'false', overwriteFile: 'false',
    description: crypto.randomUUID(),
    checks: '"file.size" <= ' + limit + ' AND "file.mime" = "' + mime + '"',
  }
  const unsigned = part({ typ: 'JWT', alg: 'HS256', kid: publicKey }) + '.'
    + part({ ...fields, iat: expire - 600, exp: expire })
  return { token: unsigned + '.' + b64url(await hmac('SHA-256', unsigned)), expire, fields }
}

async function removeDueAssets() {
  const due = checked(await assets().select('*').is('deleted_at',null).lte('delete_after',iso(seconds()))
    .order('delete_after').limit(5)) as Asset[]
  let removed = 0
  for (const row of due) {
    const lease = checked(await assets().update({ delete_after: iso(seconds() + 300), delete_error: 'ImageKit 正在删除' })
      .eq('id',row.id).eq('delete_after',row.delete_after!).is('deleted_at',null).select('id').maybeSingle())
    if (!lease) continue
    try {
      const remoteId = row.file_id ?? (await findUploaded(row))?.fileId
      if (remoteId && fileId.test(remoteId)) await provider('/' + remoteId, 'DELETE')
      checked(await assets().update({ deleted_at: iso(seconds()), delete_error: null }).eq('id',row.id))
      removed++
    } catch {
      console.error('ImageKit cleanup failed', row.id)
      const attempts = row.delete_attempts + 1
      await assets().update({ delete_attempts: attempts, delete_error: 'ImageKit 删除失败',
        delete_after: iso(seconds() + Math.min(3600, 60 * 2 ** Math.min(attempts, 6))) }).eq('id',row.id)
    }
  }
  return { removed }
}

Deno.serve(async request => {
  const origin = request.headers.get('origin')
  const cors = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' })
  if (origin && origins.has(origin)) {
    cors.set('Access-Control-Allow-Origin', origin)
    cors.set('Access-Control-Allow-Headers', 'authorization, apikey, x-client-info, content-type')
    cors.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
    cors.set('Access-Control-Max-Age', '600')
  }
  let version2 = false
  const reply = (data: unknown, status = 200) => Response.json(version2 ? {ok:true,data,error:null} : data, { status, headers: cors })
  const reject = (error: HttpError) => Response.json(version2
    ? {ok:false,data:null,error:{code:error.code,message:error.message}} : {message:error.message},
  {status:error.status,headers:cors})
  if (origin && !origins.has(origin)) return reject(new HttpError(403,'此来源未获授权。'))
  if (request.method === 'OPTIONS') return new Response(null,{ status:204,headers:cors })
  if (request.method !== 'POST') return reject(new HttpError(405,'请求无效。'))
  try {
    const body = await request.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400,'参数无效。')
    version2 = body.responseVersion === 2
    if (body.action === 'cleanup' && cronSecret && request.headers.get('x-imagekit-cron') === cronSecret) {
      if (!enabled) throw new HttpError(503,'ImageKit 暂未配置。')
      return reply(await removeDueAssets())
    }
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) throw new HttpError(401,'请先登录。')
    const identity = await supabase.auth.getUser(token)
    const owner = identity.data.user?.id
    if (identity.error?.status === 0) throw new HttpError(503,'网络异常，暂时无法验证登录状态。','NETWORK')
    if (identity.error?.status === 504) throw new HttpError(504,'登录服务响应超时，请稍后重试。')
    if ((identity.error?.status ?? 0) >= 500) throw new HttpError(503,'登录服务暂时不可用，请稍后重试。')
    if (identity.error || !owner) throw new HttpError(401,'登录状态已失效，请重新登录后再同步。')
    if (body.user_id !== owner) throw new HttpError(403,'此账号无权操作图片。')
    if (body.action === 'status') return reply({ enabled, maxBytes })
    if (!enabled) throw new HttpError(503,'ImageKit 暂未配置。')
    if (body.action === 'cleanup-status') {
      const pending = await assets().select('id',{ count:'exact',head:true }).eq('user_id',owner)
        .is('deleted_at',null).not('delete_after','is',null).gte('delete_attempts',3)
      checked(pending)
      return reply({ count:pending.count ?? 0 })
    }
    if (body.action === 'sign') return reply(await authorizeUpload(owner,body))
    if (body.action === 'view' && Array.isArray(body.ids) && body.ids.length <= 24 && kinds.has(body.kind) &&
        body.ids.every((id: unknown) => typeof id === 'string' && photoId.test(id))) {
      if (!body.ids.length) return reply({ assets: [] })
      const rows = checked(await assets().select('*').eq('user_id',owner).eq('kind',body.kind).in('id',body.ids)
        .is('delete_after',null).is('deleted_at',null).not('file_id','is',null)) as Asset[]
      return reply({ assets:await Promise.all(rows.map(async row=>({ id:row.id, fileId:row.file_id, url:row.file_url,
        signedUrl:await deliveryUrl(row,body.original === true) }))) })
    }
    if (!photoId.test(String(body.id ?? ''))) throw new HttpError(400,'图片标识无效。')
    if (body.action === 'attach' || body.action === 'restore') {
      const caption = body.caption ?? ''
      if (typeof caption !== 'string' || Array.from(caption).length > 500) throw new HttpError(400,'照片说明不能超过 500 字。')
      const restoring = body.action === 'restore'
      const args = { p_owner:owner,p_id:body.id,p_caption:caption,p_artwork:body.artwork===true }
      const attached = restoring
        ? checked(await supabase.rpc('restore_verified_imagekit_photo',{ ...args,p_media_only:body.mediaOnly===true }))
        : checked(await supabase.rpc('attach_verified_imagekit_photo',args))
      if (restoring && !attached) throw new HttpError(409,'这张照片暂时无法恢复，请检查记录或照片的删除期限。')
      return reply({ attached })
    }
    const row = checked(await assets().select('*').eq('user_id',owner).eq('id',body.id).maybeSingle()) as Asset | null
    if (body.action === 'discard') {
      if (row && body.fileId && row.file_id && row.file_id !== body.fileId) throw new HttpError(409,'图片标识已变化。')
      if (row) checked(await supabase.rpc('queue_imagekit_asset_delete',{ p_owner:owner,p_id:row.id }))
      return reply({ accepted:true },202)
    }
    if (body.action === 'finish') {
      if (!row || row.delete_after || row.deleted_at) throw new HttpError(404,'找不到可用的图片。')
      if (row.file_id) return reply({ fileId:row.file_id,url:row.file_url })
      if (!fileId.test(String(body.fileId ?? ''))) throw new HttpError(400,'图片标识无效。')
      const remote = await provider('/' + body.fileId + '/details')
      if (!remote) throw new HttpError(409,'上传尚未确认，请重试。')
      return reply(await finalize(row,remote))
    }
    throw new HttpError(400,'请求无效。')
  } catch (error) {
    if (error instanceof HttpError) return reject(error)
    if (error instanceof SyntaxError) return reject(new HttpError(400,'请求无效。'))
    if (error instanceof Error && error.name === 'TimeoutError') return reject(new HttpError(504,'图片服务响应超时，请稍后重试。'))
    if (error instanceof TypeError && /fetch|network/i.test(error.message)) {
      return reject(new HttpError(503,'网络异常，暂时无法连接图片服务。','NETWORK'))
    }
    console.error('ImageKit operation failed',error instanceof Error ? error.message : 'unknown')
    return reject(new HttpError(503,'图片服务暂时不可用，请稍后重试。'))
  }
})
