import { ref, shallowRef, watch } from 'vue'
import { appStore } from '../stores/appStore.js'
import { activeArchiveId } from '../repository/local/index.ts'
import { openArchiveDb } from '../repository/local/db.ts'
import { localNotifySettings, localNotifyPending, writeLocalNotifySettings, ackLocalNotifySettings, localNotifyHistory } from '../repository/local/notifications.ts'
import { archiveCloudSession, cloudUser, supabase } from './supabase.js'
import { notifyDefaults, notifyDay, notifyPatch } from '../../supabase/functions/_shared/notify-rules.js'

export const notificationSettings = shallowRef({ ...notifyDefaults })
export const notifyProfile = ref('')
export const notifyOwner = ref('')
export const wechatAvailable = ref(false)
export const notifyLoaded = ref(false)
export const notifyBusy = ref(false)
export const notifyError = ref('')
export const notifyFeedback = ref('')
export const notifyCloudPending = ref(false)
export const noticeLogs = shallowRef([])
export const localNoticeLogs = shallowRef([])
export const failureLogs = shallowRef([])
export const failedNotices = ref(0)
let revision = 0
let readVersion = 0
let client
let boundAccount = ''
let cloudQueue = Promise.resolve()

function queueCloud(work) {
  const result = cloudQueue.then(work)
  cloudQueue = result.catch(() => {})
  return result
}

export async function invokeNotify(service, body) {
  const { data, error } = await service.functions.invoke('notify-dispatch',{body,timeout:12_000})
  if (!error) return data
  const result = await error.context?.json?.().catch(() => null)
  throw Error(result?.message || '微信提醒服务暂时不可用。')
}

export const cloudNotifyTargets = () => client ? invokeNotify(client,{action:'targets'}) : Promise.resolve(null)

async function accountFor(profile) {
  if (!profile) return cloudUser.value?.id || ''
  const [binding] = await (await openArchiveDb()).select('SELECT account_id FROM sync_binding WHERE profile_id=? AND enabled=1',[profile])
  return binding?.account_id || ''
}

async function getClient(profile, account) {
  if (!account || account !== cloudUser.value?.id) return null
  if (!profile) return appStore.localArchive ? null : supabase
  return (await archiveCloudSession()).client
}

async function applyRemote(data, generation) {
  if (!data?.settings) return
  const current = notificationSettings.value
  const profile = notifyProfile.value
  if (!profile || data.settings.updated_at || data.settings.webhook_tail) {
    const { webhook_tail, paused, last_test_at, updated_at } = data.settings
    const next = { ...current,...notifyPatch(data.settings),webhook_tail,paused,last_test_at,updated_at,
      ...(profile ? {local_fallback:current.local_fallback} : {}) }
    notificationSettings.value = next
    const { wechat_enabled: _ignored, ...local } = notifyPatch(next)
    const changed = Object.fromEntries(Object.entries(local).filter(([key,value])=>current[key]!==value))
    if (profile && Object.keys(changed).length) await writeLocalNotifySettings(profile,changed)
  }
  if (generation !== revision) return
  noticeLogs.value = data.logs ?? []
  failedNotices.value = data.failed ?? 0
  failureLogs.value = data.failureLogs ?? []
}

async function readOrSaveCloud(service, profile, account, extra = {}) {
  const pending = await localNotifyPending(profile,account)
  const patch = { ...pending,...extra }
  const data = Object.keys(patch).length
    ? await invokeNotify(service,{action:'settings',patch})
    : await invokeNotify(service,{action:'get'})
  if (Object.keys(pending).length) await ackLocalNotifySettings(profile,account,pending)
  return data
}

export async function refreshLocalNoticeLogs() {
  const scope = notifyProfile.value
  if (!scope) return
  const rows = await localNotifyHistory(scope,notifyDay())
  if (scope === notifyProfile.value) localNoticeLogs.value = rows
}

async function refreshCloud(generation) {
  const profile = notifyProfile.value, account = boundAccount, request = ++readVersion
  const current = () => generation === revision && request === readVersion && !notifyBusy.value
  try {
    const next = client || await getClient(profile,account)
    if (!current() || !next) return
    client = next
    wechatAvailable.value = true
    const data = await queueCloud(() => current() ? readOrSaveCloud(next,profile,account) : null)
    if (!current() || !data) return
    await applyRemote(data,generation)
    if (current()) { notifyCloudPending.value = false; notifyError.value = '' }
  } catch (error) { if (current()) notifyError.value = error.message }
}

export async function loadNotificationSettings({keep = false} = {}) {
  if (keep) return notifyBusy.value ? undefined : refreshCloud(revision)
  const generation = ++revision
  const profile = appStore.localArchive ? activeArchiveId.value : ''
  notifyLoaded.value = false
  notifyProfile.value = profile
  notifyOwner.value = profile || cloudUser.value?.id || ''
  notificationSettings.value = { ...notifyDefaults }
  noticeLogs.value = []
  localNoticeLogs.value = []
  failedNotices.value = 0
  failureLogs.value = []
  wechatAvailable.value = false
  notifyCloudPending.value = false
  notifyError.value = ''
  notifyFeedback.value = ''
  client = null
  boundAccount = ''
  try {
    const [local, account] = await Promise.all([profile ? localNotifySettings(profile) : notifyDefaults, accountFor(profile)])
    if (generation !== revision) return
    notificationSettings.value = { ...local }
    boundAccount = account
    if (profile) void refreshLocalNoticeLogs().catch(() => {})
    const pending = await localNotifyPending(profile,account)
    if (generation !== revision) return
    notifyCloudPending.value = Object.keys(pending).length>0
    // The device can plan reminders while the cloud request is still in flight.
    if (profile) notifyLoaded.value = true
    await refreshCloud(generation)
  } catch (error) {
    if (generation === revision) notifyError.value = error.message
  } finally {
    if (generation === revision) notifyLoaded.value = true
  }
}

export async function changeNotificationSettings(values) {
  if (!notifyLoaded.value || notifyBusy.value || !notifyOwner.value) return false
  const generation = revision, profile = notifyProfile.value, account = boundAccount
  let patch
  try { patch = notifyPatch(values) } catch (error) { notifyError.value = error.message; return false }
  if (!Object.keys(patch).length) return true
  ++readVersion
  notifyError.value = ''; notifyFeedback.value = ''; notifyBusy.value = true
  const cloudOnly = Object.hasOwn(patch,'wechat_enabled')
  const needsCloud = !profile || cloudOnly || Object.keys(patch).some(key=>key!=='local_fallback') && Boolean(account)
  let localSaved = false
  try {
    if (profile && !cloudOnly) {
      await writeLocalNotifySettings(profile,patch,account)
      localSaved = true
      if (generation !== revision) return false
      notificationSettings.value = { ...notificationSettings.value,...patch }
      if (needsCloud) notifyCloudPending.value = true
      if (appStore.platform.mobileOS === 'android') {
        const { flushAndroidReminderPlan } = await import('./localReminderRuntime.js')
        await flushAndroidReminderPlan()
      }
    }
    if (generation!==revision) return false
    if (needsCloud) {
      const service = client || await getClient(profile,account)
      if (!service) throw Error('请登录云账号后重试。')
      if (generation !== revision) return false
      client = service
      wechatAvailable.value = true
      const data = await queueCloud(() => readOrSaveCloud(service,profile,account,!profile || cloudOnly ? patch : {}))
      if (generation !== revision) return false
      await applyRemote(data,generation)
      if (generation === revision) notifyCloudPending.value = false
    }
    if (generation === revision) notifyFeedback.value = '提醒设置已保存。'
    return true
  } catch (error) {
    if (generation === revision) {
      if (localSaved && needsCloud) notifyCloudPending.value = true
      else notifyError.value = error.message || '保存失败，请重试。'
    }
    return localSaved
  } finally { notifyBusy.value = false }
}

export async function performWechatAction(action, payload = {}) {
  if (!client || notifyBusy.value) return false
  const generation = revision
  const profile = notifyProfile.value, account = boundAccount, service = client
  ++readVersion
  notifyBusy.value = true; notifyError.value = ''; notifyFeedback.value = ''
  try {
    const patch = action==='bind' && notifyProfile.value && !notificationSettings.value.updated_at
      ? notifyPatch(notificationSettings.value) : undefined
    const data = await queueCloud(async () => {
      const pending = await localNotifyPending(profile,account)
      if (Object.keys(pending).length) await readOrSaveCloud(service,profile,account)
      return invokeNotify(service,{ action,...payload,patch })
    })
    if (generation !== revision) return false
    await applyRemote(data,generation)
    if (generation !== revision) return false
    notifyCloudPending.value = false
    if (data.result && data.result !== 'sent') notifyError.value = data.message || '暂时未送达。'
    else notifyFeedback.value = { bind:'绑定已保存。',test:'测试消息已发送。',unlink:'已解绑机器人。',retry:'提醒已重新发送。' }[action] || ''
    return !data.result || data.result === 'sent'
  } catch (error) {
    if (generation === revision) notifyError.value = error.message
    return false
  } finally { notifyBusy.value = false }
}

export function startNotificationSettings() {
  const refresh = () => void loadNotificationSettings()
  const refreshWhenVisible = () => { if (!document.hidden && notifyLoaded.value) void loadNotificationSettings({keep:true}) }
  const stop = watch([activeArchiveId,() => cloudUser.value?.id],refresh,{immediate:true})
  window.addEventListener('xingxuji:notification-binding',refresh)
  window.addEventListener('online',refreshWhenVisible)
  document.addEventListener('visibilitychange',refreshWhenVisible)
  return () => {
    stop()
    window.removeEventListener('xingxuji:notification-binding',refresh)
    window.removeEventListener('online',refreshWhenVisible)
    document.removeEventListener('visibilitychange',refreshWhenVisible)
  }
}
