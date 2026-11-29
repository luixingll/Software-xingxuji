import { createClient } from 'npm:@supabase/supabase-js@2.99.2'
import { notifyDefaults, notifyPatch, notifyDay, shiftNotifyDay, notifyAt, notifyCandidates,
  itemKey, reminderPlan, pickCloudBatches, wechatMessage, isDeliveryId } from '../_shared/notify-rules.js'
import { robotKey, encryptRobot, decryptRobot, sendRobot } from './wechat.js'

const environment = (name: string) => Deno.env.get(name)
const server = createClient(environment('SUPABASE_URL')!, environment('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } })
const origins = new Set((environment('NOTIFY_ALLOWED_ORIGINS') ?? '').split(',').map(value => value.trim()).filter(Boolean))
const logFields = 'id,notify_type,ref_id,title,plan_time,send_date,status,errcode,error_msg,deferred_reason,retry_at,retryable,created_at,delivery_id'
const secret = environment('NOTIFY_ENCRYPTION_KEY')
const cronSecret = environment('NOTIFY_CRON_SECRET')

function checked(result, operation = 'request') {
  if (result.error) {
    console.error('notify database operation failed', { operation, code:result.error.code })
    throw Error('数据库暂时无法处理提醒。')
  }
  return result.data
}

class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

async function settingsFor(owner: string) {
  const existing = checked(await server.from('notify_settings').select('*').eq('user_id',owner).maybeSingle())
  return existing ?? { ...notifyDefaults, user_id:owner, key_tail:null, paused:false, last_test_at:null }
}

function safeSettings(source) {
  return { ...Object.fromEntries(Object.keys(notifyDefaults).map(key => [key,source[key]])),
    webhook_tail:source.key_tail, paused:source.paused, last_test_at:source.last_test_at, updated_at:source.updated_at ?? null }
}

async function state(owner: string) {
  const now = Date.now(), today = notifyDay(now)
  const [settings, logs, failures] = await Promise.all([settingsFor(owner),
    server.from('notify_logs').select(logFields).eq('user_id',owner).gte('created_at',new Date(notifyAt(today,'00:00')).toISOString())
      .order('created_at',{ascending:false}).limit(100),
    server.from('notify_logs').select(logFields,{count:'exact'}).eq('user_id',owner).eq('status','failed')
      .gte('created_at',new Date(now - 7 * 86_400_000).toISOString()).order('created_at',{ascending:false}).limit(50),
  ])
  return { settings:safeSettings(settings), logs:checked(logs), failed:failures.count ?? 0, failureLogs:checked(failures) }
}

async function targets(owner: string, first: string, last: string) {
  return checked(await server.rpc('notify_targets',{ p_owner:owner,p_first:first,p_last:last }))
}

async function candidatesFor(settings, today: string) {
  const yesterday = shiftNotifyDay(today,-1)
  const tomorrow = shiftNotifyDay(today,1)
  const data = await targets(settings.user_id,yesterday,tomorrow)
  return [yesterday,today,tomorrow].flatMap(day=>notifyCandidates(data,day,settings))
}

async function deliver(settings, mode: string, items, now: number, retry?: string) {
  let key
  try { key = await decryptRobot(settings.webhook_key,settings.user_id,secret) }
  catch { return { state:'disabled',message:'无法读取机器人配置，请重新绑定。' } }
  const claimed = checked(await server.rpc('notify_claim',{p_owner:settings.user_id,p_hash:settings.key_hash,p_mode:mode,
    p_items:items,p_retry:retry ?? null}))
  if (claimed.state !== 'claimed') return claimed
  const result = await sendRobot(key,wechatMessage(mode,claimed.items),now)
  checked(await server.rpc('notify_finish',{p_id:claimed.id,p_state:result.state,p_code:result.code,p_message:result.message,
    p_retryable:result.retryable,p_retry_at:result.retryAt ?? null}))
  return result
}

async function runOwner(settings, now: number, today: string) {
  const owner = settings.user_id
  const candidates = await candidatesFor(settings,today)
  if (!candidates.some(item => item.time && item.at <= now || item.day <= today && reminderPlan(item.day,'',settings).at <= now)) return
  const logs = []
  let cursor = ''
  for (;;) {
    let query = server.from('notify_logs').select('id,notify_type,ref_id,send_date,status,retry_at').eq('user_id',owner)
      .in('notify_type',['todo','habit','digest']).gte('send_date',shiftNotifyDay(today,-1)).order('id').limit(500)
    if (cursor) query = query.gt('id',cursor)
    const rows = checked(await query)
    logs.push(...rows)
    if (rows.length < 500) break
    cursor = rows.at(-1).id
  }
  const batches = pickCloudBatches({candidates,logs,now,today,prefs:settings})
  for (const batch of batches) {
    const result = await deliver(settings,batch.mode,batch.items,now)
    if (result.state !== 'sent' && result.state !== 'duplicate') break
  }
}

async function runDispatch() {
  checked(await server.rpc('notify_expire'))
  const now = Date.now(), today = notifyDay(now)
  let cursor: string | null = null, failures = 0
  for (;;) {
    let request = server.from('notify_settings').select('*').eq('enabled',true).eq('wechat_enabled',true).order('user_id').limit(50)
    if (cursor) request = request.gt('user_id',cursor)
    const rows = checked(await request)
    if (!rows.length) break
    for (let index = 0; index < rows.length; index += 8) {
      const results = await Promise.allSettled(rows.slice(index,index+8).map(settings => runOwner(settings,now,today)))
      failures += results.filter(result => result.status === 'rejected').length
    }
    cursor = rows.at(-1).user_id
    if (rows.length < 50) break
  }
  return { ok:true, failedAccounts:failures }
}

async function handle(owner: string, body) {
  const now = Date.now(), today = notifyDay(now)
  if (body.action === 'get') return state(owner)
  if (body.action === 'targets') return targets(owner,shiftNotifyDay(today,-1),shiftNotifyDay(today,1))
  const old = await settingsFor(owner)
  if (['settings','bind','unlink'].includes(body.action)) {
    let patch
    if (body.action === 'settings') {
      try { patch = notifyPatch(body.patch) } catch (error) { throw new RequestError(error.message) }
      if (!Object.keys(patch).length) return state(owner)
      if (patch.wechat_enabled && !old.webhook_key) throw new RequestError('请先绑定企业微信群机器人。')
      if (patch.wechat_enabled) Object.assign(patch,{ failures:0,paused:false })
    } else if (body.action === 'bind') {
      let key
      try { key=robotKey(body.webhook) } catch (error) { throw new RequestError(error.message) }
      let preferences
      try { preferences = notifyPatch(body.patch) } catch (error) { throw new RequestError(error.message) }
      delete preferences.wechat_enabled
      patch = { ...preferences,...await encryptRobot(key,owner,secret),last_test_at:null,failures:0,paused:false }
    } else {
      patch = { webhook_key:null,key_hash:null,key_tail:null,wechat_enabled:false,failures:0,paused:false,last_test_at:null }
    }
    // The insert side of an upsert validates CHECK constraints before finding an existing row.
    // Initialize with valid defaults, then update the stored row without replacing its binding.
    checked(await server.from('notify_settings').upsert({user_id:owner},{onConflict:'user_id',ignoreDuplicates:true}), 'initialize settings')
    let update = server.from('notify_settings').update({ ...patch,updated_at:new Date(now).toISOString() }).eq('user_id',owner)
    if (patch.wechat_enabled === true) update = update.not('webhook_key','is',null)
    const updated = checked(await update.select('user_id').maybeSingle(), 'save settings')
    if (!updated) throw new RequestError('机器人绑定已变更，请刷新后重试。',409)
    return state(owner)
  }
  if (!old.webhook_key) throw new RequestError('请先绑定企业微信群机器人。')
  let result
  if (body.action === 'test') {
    result = await deliver(old,'test',[{type:'test',id:crypto.randomUUID(),day:today,title:'连接测试',at:now}],now)
  } else if (body.action === 'retry' && isDeliveryId(body.id)) {
    const log = checked(await server.from('notify_logs').select(logFields).eq('user_id',owner).eq('id',body.id).maybeSingle())
    if (!log || log.status !== 'failed' || !log.retryable) throw new RequestError('该记录无法重试。')
    const job = checked(await server.from('notify_deliveries').select('id,mode,items').eq('user_id',owner).eq('id',log.delivery_id).maybeSingle())
    if (!job) throw new RequestError('找不到原提醒。')
    const allowed = new Set((await candidatesFor(old,today)).filter(item => job.mode === 'digest'
      ? item.day === today : item.at <= now || job.mode === 'bulk').map(itemKey))
    const stillDue = job.items.filter(item => allowed.has(itemKey(item)))
    if (job.mode === 'test') result = await deliver(old,'test',[{type:'test',id:crypto.randomUUID(),day:today,title:'连接测试',at:now}],now)
    else if (stillDue.length) result = await deliver(old,job.mode,job.mode === 'digest' ? [job.items[0],...stillDue] : stillDue,now,job.id)
    else throw new RequestError('这些事项已完成、变更或不在提醒范围内。')
  } else throw new RequestError('无效的提醒操作。')
  const messages = { test_limit:'每分钟可测试一次，每天最多测试十次。', rate:'发送过于频繁，请稍后再试。',
    duplicate:'这条提醒已处理。', busy:'有提醒正在发送，请稍后重试。', disabled:'请先启用微信提醒。' }
  return { ...await state(owner), result:result.state, message:result.message || messages[result.state] || null }
}

Deno.serve(async request => {
  const origin = request.headers.get('origin')
  const cors = origin && origins.has(origin) ? { 'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS',
    'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info, x-supabase-api-version',Vary:'Origin' } : {}
  const send = (body,status = 200) => Response.json(body,{status,headers:{...cors,'Cache-Control':'no-store'}})
  if (origin && !origins.has(origin)) return send({message:'此来源未获授权。'},403)
  if (request.method === 'OPTIONS') return new Response(null,{status:204,headers:cors})
  if (request.method !== 'POST') return send({message:'请求无效。'},405)
  try {
    if (cronSecret && request.headers.get('x-notify-cron') === cronSecret) return send(await runDispatch())
    const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    if (!token) return send({message:'请先登录云账号。'},401)
    const identity = await server.auth.getUser(token)
    if (identity.error || !identity.data.user) return send({message:'云端登录已过期。'},401)
    const reader = request.body?.getReader()
    if (!reader) throw new RequestError('请求无效。')
    let size = 0, text = ''
    const decoder = new TextDecoder()
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.length
      if (size > 8192) { await reader.cancel(); throw new RequestError('请求过长。',413) }
      text += decoder.decode(chunk.value,{stream:true})
    }
    let body
    try { body = JSON.parse(text + decoder.decode()); if (!body || typeof body !== 'object') throw Error() }
    catch { throw new RequestError('请求无效。') }
    return send(await handle(identity.data.user.id,body))
  } catch (error) {
    return send({message:error instanceof RequestError ? error.message : '提醒服务暂时不可用，请稍后重试。'},error instanceof RequestError ? error.status : 503)
  }
})
