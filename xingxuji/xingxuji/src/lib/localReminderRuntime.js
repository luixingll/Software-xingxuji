import { shallowRef, ref, watch } from 'vue'
import { registerPlugin } from '@capacitor/core'
import { appStore } from '../stores/appStore.js'
import { subscribeEntries } from './data.js'
import { notificationSettings, notifyLoaded, notifyOwner, notifyProfile, cloudNotifyTargets, refreshLocalNoticeLogs } from './notifications.js'
import { localNotifyTargets, localNotifyClaim, localNotifyFinish, localNotifyHistory } from '../repository/local/notifications.ts'
import { nativeActive } from '../utils/nativeLifecycle.js'
import { notifyDay, shiftNotifyDay, notifyCandidates, itemKey, reminderSummary, reminderItemText,
  isReminderCurrent, isReminderDue } from '../../supabase/functions/_shared/notify-rules.js'

const title = '星序集 · 本地提醒'
const namespace = 'xingxuji:local-reminder'
const firstId = 27_000_000
const lastId = firstId + 1024
const testId = lastId
const channel = 'sx_daily_reminders'
const permissionEvent = 'xingxuji:reminder-permission'
export const localReminderAlert = ref('')
export const localReminderError = ref('')
export const nativeReminderSchedule = shallowRef(null)
export const browserNoticeLogs = shallowRef([])
const androidReminders = registerPlugin('DailyReminders')
const onAndroid = () => appStore.platform.mobileOS === 'android'
const noChannel = '请打开系统通知设置中的「待办和习惯提醒」类别。'
const iosPlugin = () => import('@capacitor/local-notifications').then(module => module.LocalNotifications)
let worker
let alertTimer

function withNativeDeadline(request, ms = 7_000) {
  let timeout
  const deadline = new Promise((_, reject) => {
    timeout = setTimeout(() => reject(Error('系统没有回应，请重新打开星序集后再试。')), ms)
  })
  return Promise.race([request, deadline]).finally(() => clearTimeout(timeout))
}

const androidBackend = {
  getPending: () => withNativeDeadline(androidReminders.list({ sent:false })),
  getDeliveredNotifications: () => withNativeDeadline(androidReminders.list({ sent:true })),
  cancel: payload => withNativeDeadline(androidReminders.cancel(payload)),
  async schedule({ notifications }) {
    const items = notifications.map(({ id, title, body, schedule, extra }) => ({ id, title, body, details:extra.details, at:schedule.at.getTime(), extra }))
    const result = await withNativeDeadline(androidReminders.schedule({ notifications:items }))
    return { warning:!result.exact }
  },
}

export async function requestLocalReminderPermission({ openSettings = false } = {}) {
  try {
    if (appStore.platform.native) {
      if (onAndroid()) {
        const state = await withNativeDeadline(androidReminders.allowNotifications({ openSettings }), 30_000)
        if (openSettings && !state.channelEnabled && !state.opened) throw Error(noChannel)
        return state.allowed && state.channelEnabled
      }
      const plugin = await iosPlugin()
      return (await withNativeDeadline(plugin.requestPermissions(), 30_000)).display === 'granted'
    }
    if (appStore.platform.desktop) return true
    return typeof Notification !== 'undefined' && (await Notification.requestPermission()) === 'granted'
  } catch (error) {
    if (openSettings) throw error
    return false
  }
  finally { window.dispatchEvent(new Event(permissionEvent)) }
}

export async function openExactReminderSettings() {
  try {
    return await withNativeDeadline(androidReminders.openExactSettings())
  } finally { window.dispatchEvent(new Event(permissionEvent)) }
}

export async function scheduleLocalReminderTest() {
  if (onAndroid()) {
    const result = await withNativeDeadline(androidReminders.test())
    return { immediate:true, scheduled:result.scheduled }
  }
  if (!await requestLocalReminderPermission()) throw Error('请先在系统设置中允许星序集的通知。')
  const plugin = await iosPlugin()
  await withNativeDeadline(plugin.schedule({ notifications:[{
    id:testId, title, body:'本地通知测试成功。', foreground:true,
    schedule:{ at:new Date(Date.now()+10_000) },
  }] }))
  return { immediate:false, scheduled:true }
}

function groupReminders(rows) {
  const groups = new Map()
  for (const row of rows) {
    const key = row.at
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key).push(row)
  }
  return [...groups.values()].map(items => {
    const item = items[0]
    const keys = items.map(itemKey).sort()
    const details = items.slice(0,30).map(row=>Array.from(reminderItemText(row)).slice(0,165).join(''))
    if (items.length > 30) details.push(`另有 ${items.length-30} 项，打开星序集查看`)
    const body = items.length > 1 ? reminderSummary(items) : item.time ? `提醒时间已到 · ${reminderItemText(item)}` : reminderItemText(item)
    return { key:keys.join('|'), items, day:item.day, at:item.at, body, details:details.join('\n') }
  }).sort((a,b)=>a.at-b.at)
}

function rememberReceipt(keys, day, key) {
  if (key === 'digest') keys.add(`${day}:digest`)
  else for (const item of key.split('|')) keys.add(item)
}

function remainingCandidates(candidates, covered, now) {
  return candidates.filter(item => isReminderCurrent(item,now) && !covered.has(itemKey(item)) && (item.time || !covered.has(`${item.day}:digest`)))
}

async function browserDisplay(body) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false
  if (navigator.serviceWorker && window.isSecureContext && location.protocol !== 'file:') {
    try {
      worker ??= navigator.serviceWorker.register('/notify-worker.js').then(() => navigator.serviceWorker.ready)
      const service = await Promise.race([worker,new Promise(resolve=>setTimeout(()=>resolve(null),2000))])
      if (service) { await service.showNotification(title,{body}); return true }
    } catch { worker = null }
  }
  try { new Notification(title,{body}); return true } catch { return false }
}

function displayInline(body) {
  clearTimeout(alertTimer)
  localReminderAlert.value = body
  alertTimer = setTimeout(()=>{localReminderAlert.value=''},10_000)
}

async function claimWeb(owner, notice) {
  const key = `${namespace}:${owner}:${notice.day}:${notice.key}`
  const claim = () => {
    try {
      if (localStorage.getItem(key)) return false
      localStorage.setItem(key,'1')
      const prefix = `${namespace}:${owner}:`
      for (const name of Object.keys(localStorage)) if (name.startsWith(prefix) && name.slice(prefix.length,prefix.length+10)<shiftNotifyDay(notice.day,-1))
        localStorage.removeItem(name)
      return true
    } catch { return !browserNoticeLogs.value.some(row=>row.ref_id===notice.key && row.send_date===notice.day) }
  }
  return navigator.locks?.request ? navigator.locks.request(key,claim) : claim()
}

async function displayForeground(profile, owner, notice) {
  if (!await (profile ? localNotifyClaim(profile,notice) : claimWeb(owner,notice))) return
  let message = '', status = 'sent'
  try {
    if (appStore.platform.desktop) {
      const { invoke } = await import('@tauri-apps/api/core')
      await invoke('present_archive_reminder',{ title,body:notice.body })
    } else if (!await browserDisplay(notice.body)) {
      status = 'skipped'
      message = '浏览器未授权系统通知，已在页面提醒'
      displayInline(notice.body)
    }
  } catch {
    status = 'failed'
    message = '系统无法显示通知，已在页面提醒'
    displayInline(notice.body)
  }
  if (profile) await localNotifyFinish(profile,notice,status,message)
  else browserNoticeLogs.value = [{ id:crypto.randomUUID(),notify_type:'local',ref_id:notice.key,title:notice.body,
    plan_time:new Date(notice.at).toISOString(),created_at:new Date().toISOString(),send_date:notice.day,status,error_msg:message },...browserNoticeLogs.value].slice(0,100)
}

async function reconcileNative(profile, candidates, now, current) {
  const android = onAndroid()
  const plugin = android ? androidBackend : await iosPlugin()
  const pending = (await plugin.getPending()).notifications.filter(item=>item.id>=firstId && item.id<lastId)
  if (!current()) return
  if (!profile) {
    if (pending.length) await plugin.cancel({notifications:pending.map(({id})=>({id}))})
    return
  }
  const state = android ? await withNativeDeadline(androidReminders.status()) : {
    allowed:(await plugin.checkPermissions()).display === 'granted', exact:true, channelEnabled:true,
  }
  if (!current()) return
  if (!state.allowed || !state.channelEnabled) {
    if (pending.length) await plugin.cancel({notifications:pending.map(({id})=>({id}))})
    if (current()) localReminderError.value = state.allowed ? noChannel : '本地提醒尚未获得系统通知权限。'
    return
  }
  const exact = state.exact
  const delivered = (await plugin.getDeliveredNotifications()).notifications.filter(item=>item.id>=firstId && item.id<lastId)
  const deliveredIds = new Set(delivered.map(item => item.id))
  const stored = new Map(pending.map(item => [item.id,item.extra]))
  const history = await localNotifyHistory(profile,shiftNotifyDay(notifyDay(now),-1))
  const recorded = new Set()
  const covered = new Set()
  for (const item of history) {
    if (item.status !== 'sent') continue
    recorded.add(`${item.send_date}:${item.ref_id}`)
    rememberReceipt(covered,item.send_date,item.ref_id)
  }
  for (const item of delivered) {
    const entry = item.extra ?? stored.get(item.id)
    if (entry?.profile !== profile) continue
    const key = `${entry.day}:${entry.key}`
    if (!recorded.has(key)) await localNotifyFinish(profile,entry,'sent')
    recorded.add(key)
    rememberReceipt(covered,entry.day,entry.key)
  }
  if (!current()) return
  const reminders = groupReminders(remainingCandidates(candidates,covered,now))
  const managed = new Map(reminders.map(notice=>[`${notice.day}:${notice.key}`,notice]))
  const keep = new Set(deliveredIds)
  const remove = pending.filter(item=>{
    if (deliveredIds.has(item.id)) return false
    const entry = item.extra
    const expected = entry?.profile===profile ? managed.get(`${entry.day}:${entry.key}`) : null
    if (!expected || (entry.plannedAt ?? entry.at)!==expected.at || (entry.plannedBody ?? item.body)!==expected.body || entry.details!==expected.details
      || (entry.at>now && entry.exact!==exact)) return true
    keep.add(item.id)
    managed.delete(`${entry.day}:${entry.key}`)
    return false
  })
  if (remove.length) await plugin.cancel({notifications:remove.map(({id})=>({id}))})
  if (!current()) return
  const scheduled = pending.filter(item => keep.has(item.id) && !deliveredIds.has(item.id)).map(item => item.extra.at)
  let id = firstId
  const notifications = []
  for (const notice of managed.values()) {
    if (notifications.length+scheduled.length>=60) break
    const clock = Date.now()
    const catchUp = notice.at <= clock
    if (catchUp && !notice.items.some(item => isReminderDue(item,clock))) continue
    // Give the native bridge time to register reminders that became due while the records were read.
    const at = catchUp ? clock+2_000 : notice.at
    const body = notice.body
    while (keep.has(id)) id++
    notifications.push({id:id++,title,body,channelId:channel,foreground:true,isExactNotification:exact,
      schedule:{at:new Date(at),allowWhileIdle:true},
      extra:{profile,key:notice.key,day:notice.day,at,body,details:notice.details,plannedAt:notice.at,plannedBody:notice.body,exact}})
  }
  let downgraded = false
  if (notifications.length && current()) {
    const result = await plugin.schedule({notifications})
    downgraded = Boolean(result?.warning)
    scheduled.push(...notifications.map(item => item.extra.at))
  }
  if (current()) {
    const today = notifyDay(now)
    const upcoming = scheduled.filter(at => at > now)
    nativeReminderSchedule.value = { exact:exact && !downgraded, count:scheduled.length,
      next:Math.min(...upcoming), nextToday:Math.min(...upcoming.filter(at => notifyDay(at) === today)),
      nextLater:Math.min(...upcoming.filter(at => notifyDay(at) > today)), waiting:scheduled.some(at => at <= now) }
  }
}

export function startLocalReminderRuntime() {
  let pending = Promise.resolve(), queued = false, stopped = false, timer
  let targetsCache = { owner:'', from:'', until:0, data:null }
  let lastOwner = ''
  async function refresh() {
    if (stopped || !notifyLoaded.value) return
    const settings = notificationSettings.value, profile = notifyProfile.value, owner = notifyOwner.value
    if (lastOwner !== owner) { lastOwner=owner; browserNoticeLogs.value=[]; localReminderAlert.value=''; nativeReminderSchedule.value=null }
    const current = () => !stopped && notifyLoaded.value && owner===notifyOwner.value && settings===notificationSettings.value
    const native = appStore.platform.native
    localReminderError.value = ''
    if (!owner || !settings.enabled || !settings.local_fallback) {
      nativeReminderSchedule.value = null
      if (native) await reconcileNative('',[],Date.now(),current)
      return
    }
    const now = Date.now(), today = notifyDay(now), yesterday = shiftNotifyDay(today,-1), tomorrow = shiftNotifyDay(today,1)
    let data
    if (profile) data = await localNotifyTargets(profile,yesterday,tomorrow)
    else if (targetsCache.owner===owner && targetsCache.from===today && now<targetsCache.until) data = targetsCache.data
    else {
      data = await cloudNotifyTargets()
      targetsCache = {owner,from:today,until:now+25_000,data}
    }
    if (!data || !current()) return
    const candidates = [yesterday,today,tomorrow].flatMap(day=>notifyCandidates(data,day,settings))
    if (native) await reconcileNative(profile,candidates,now,current)
    else {
      const covered = new Set()
      const history = profile ? await localNotifyHistory(profile,yesterday) : browserNoticeLogs.value
      for (const item of history) rememberReceipt(covered,item.send_date,item.ref_id)
      const due = remainingCandidates(candidates,covered,now).filter(item=>isReminderDue(item,now))
      for (const notice of groupReminders(due)) {
        if (!current()) break
        await displayForeground(profile,owner,notice)
      }
    }
    if (current() && profile) await refreshLocalNoticeLogs()
  }
  function queue() {
    if (queued || stopped) return
    queued = true
    pending = pending.then(async () => { queued=false; await refresh() }).catch(error=>{
      nativeReminderSchedule.value = null
      localReminderError.value = error.code === 'CHANNEL_BLOCKED' ? noChannel : '暂时无法调度本地提醒，请重试。'
    })
  }
  const entries = subscribeEntries(()=>{ targetsCache.until=0;queue() },{poll:false})
  const stopSettings = watch([notificationSettings,notifyOwner,notifyLoaded,nativeActive],queue,{immediate:true})
  window.addEventListener('xingxuji:archive',queue)
  window.addEventListener(permissionEvent,queue)
  timer = setInterval(queue,20_000)
  return () => {
    stopped=true;clearInterval(timer);clearTimeout(alertTimer); entries();stopSettings()
    window.removeEventListener('xingxuji:archive',queue)
    window.removeEventListener(permissionEvent,queue)
  }
}
