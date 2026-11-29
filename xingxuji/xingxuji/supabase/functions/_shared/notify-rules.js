import { RECORD_TIME_ZONE, localDate, parseDate, shiftDays, weekStart } from './calendar.js'

export const notifyDefaults = Object.freeze({ enabled: false, wechat_enabled: false, notify_todo: true,
  notify_habit: true, default_time: '07:00', local_fallback: true })
export const clockPattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/
export const isReminderClock = value => typeof value === 'string' && clockPattern.test(value)
export const normalizeReminderClock = value => typeof value === 'string'
  ? value.trim().match(/^((?:[01]\d|2[0-3]):[0-5]\d)(?::[0-5]\d(?:\.\d{1,6})?)?$/)?.[1] ?? '' : ''
export const dayPattern = /^\d{4}-\d{2}-\d{2}$/
export const notifyDay = (now = Date.now()) => localDate(new Date(now))
// UTC is used as a coordinate for calendar arithmetic only. Scheduling always attaches Shanghai time.
export const shiftNotifyDay = (day, offset) => localDate(shiftDays(parseDate(day),offset))
export const notifyAt = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+08:00`)
const deliveryGrace = 6 * 60_000
const clockFormatter = new Intl.DateTimeFormat('zh-CN', {timeZone:RECORD_TIME_ZONE,hour:'2-digit',minute:'2-digit',hourCycle:'h23'})

export function notifyPatch(input) {
  const result = {}
  for (const key of Object.keys(notifyDefaults)) {
    if (!Object.hasOwn(input ?? {}, key)) continue
    const raw = input[key]
    const boolean = typeof notifyDefaults[key] === 'boolean'
    const value = boolean ? raw : normalizeReminderClock(raw)
    const valid = boolean ? typeof value === 'boolean' : Boolean(value)
    if (!valid) throw Error('提醒时间或开关值无效。')
    result[key] = value
  }
  return result
}

export function isReminderCurrent(item, now) {
  return now <= item.at + deliveryGrace
}

export const isReminderDue = (item, now) => item.at <= now && isReminderCurrent(item, now)

export function reminderPlan(day, clock, prefs) {
  const time = normalizeReminderClock(clock)
  return {day,time,at:notifyAt(day,time || prefs.default_time || notifyDefaults.default_time)}
}

export const itemKey = item => [item.type, item.id, item.day].join(':')
export const isDeliveryId = value => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)
const textTitle = value => String(value || '未命名').replace(/\s+/g, ' ').trim()

export function notifyCandidates(data, day, prefs) {
  const result = []
  const monday = localDate(weekStart(parseDate(day)))
  const checks = new Map()
  for (const row of data.checkins ?? []) {
    if (row.is_archived || row.deleted_at || row.record_date < monday || row.record_date > day) continue
    if (!checks.has(row.parent_id)) checks.set(row.parent_id, new Set())
    checks.get(row.parent_id).add(row.record_date)
  }
  function add(type, row, clock, endClock = '') {
    result.push({ type,id:row.id,title:textTitle(row.title),...reminderPlan(day,clock,prefs),
      end:normalizeReminderClock(endClock) })
  }
  if (prefs.notify_todo) for (const row of data.tasks ?? []) {
    if (row.plan_date === day && row.status === 'pending' && !row.is_completed && !row.is_archived && !row.deleted_at) add('todo', row, row.remind_time)
  }
  if (prefs.notify_habit) for (const row of data.habits ?? []) {
    const days = checks.get(row.id)
    const frequency = Number(row.payload?.frequency ?? row.frequency)
    if (row.is_archived || row.deleted_at || row.record_date > day || row.payload?.reminder_enabled === false || days?.has(day)
      || (days?.size ?? 0) >= (Number.isInteger(frequency) && frequency >= 1 && frequency <= 7 ? frequency : 7)) continue
    const configured = normalizeReminderClock(row.payload?.remind_time)
    if (configured) add('habit', row, configured)
    else add('habit', row, row.check_window_start, row.check_window_end)
  }
  return result.sort((a, b) => a.at - b.at || itemKey(a).localeCompare(itemKey(b)))
}

export function pickCloudBatches({ candidates, logs, now, today, prefs }) {
  const known = new Map(logs.map(row => [`${row.notify_type}:${row.ref_id}:${row.send_date}`, row]))
  const due = item => {
    const log = known.get(itemKey(item))
    if (item.at > now) return false
    if (log) return log.status === 'skipped' && log.retry_at && Date.parse(log.retry_at) <= now
    return isReminderCurrent(item,now)
  }
  const groups = new Map()
  const timed = candidates.filter(item=>item.time && due(item)).sort((a,b)=>a.at-b.at)
  for (const item of timed) {
    if (!groups.has(item.at)) groups.set(item.at,[])
    groups.get(item.at).push(item)
  }
  const scheduled = [...groups.values()].flatMap(rows=>splitWechatItems('items',rows)).map(items=>({mode:'items',items}))
  const days = [...new Set(candidates.filter(item=>item.day<=today).map(item=>item.day))].sort()
  const digest = days.flatMap(day=>{
    const plan = reminderPlan(day,'',prefs)
    return splitWechatItems('digest',candidates.filter(item=>item.day===day)).flatMap((rows,index)=>{
      const header = {...plan,type:'digest',id:index?`digest:${index+1}`:'digest',title:'今日摘要'}
      return due(header)?[{mode:'digest',items:[header,...rows]}]:[]
    })
  })
  return [...digest,...scheduled]
}

export const reminderItems = items => items.filter(item => item.type === 'todo' || item.type === 'habit')
const targetAt = item => item.target ?? (item.time ? notifyAt(item.day,item.time) : item.at)

export function reminderSummary(items) {
  const rows = reminderItems(items)
  if (!rows.length) return '星序集 · 提醒'
  const todos = rows.filter(item => item.type === 'todo').length
  const habits = rows.length - todos
  const counts = [todos && `${todos} 个待办`,habits && `${habits} 个习惯`].filter(Boolean).join('和 ')
  const clock = clockFormatter.format(targetAt(rows[0]))
  return `提醒时间已到 · ${counts}（${clock}）`
}

export function reminderItemText(item) {
  const type = item.type === 'todo' ? '待办' : '习惯'
  const clock = clockFormatter.format(targetAt(item))
  return `${type} · ${item.title}（${clock}${item.end ? '–' + item.end : ''}）`
}

const encoder = new TextEncoder()
const byteLength = content => encoder.encode(content).length
const messageLimit = mode => mode === 'digest' ? 4096 : 2048

function wechatTitle(title, markdown) {
  let clean = textTitle(title).replaceAll('逾期','待完成').replaceAll('未完成','待完成')
  if (markdown) clean = clean.replace(/[<>`*_\[\]#\\]/g,'')
  if (byteLength(clean) <= 1600) return clean
  let result = '', size = 0
  for (const character of clean) {
    size += byteLength(character)
    if (size > 1597) break
    result += character
  }
  return result + '…'
}

export function wechatMessage(mode, items) {
  if (mode === 'test') return { msgtype:'text',text:{content:'星序集 · 微信提醒已连接。'} }
  const rows = reminderItems(items)
  if (mode === 'digest') {
    const month = Number(items[0].day.slice(5,7)), day = Number(items[0].day.slice(8))
    const sections = [['todo','待办'],['habit','打卡']].flatMap(([type,label]) => {
      const list = rows.filter(item => item.type === type).map(item => wechatTitle(item.title,true))
      return list.length ? [`${label} ${list.length} 项 · ${list.join(' / ')}`] : []
    })
    return {msgtype:'markdown',markdown:{content:[`**星序集 · ${month}月${day}日**`,...sections].join('\n')}}
  }
  const content = rows.map(item => {
    const label = item.type === 'todo' ? '待办' : '打卡'
    const clock = clockFormatter.format(targetAt(item))
    const time = item.end ? `窗口 ${clock}-${item.end}` : clock
    return `${label}：${wechatTitle(item.title,false)}（${time}）`
  }).join('\n')
  return {msgtype:'text',text:{content}}
}

function splitWechatItems(mode, rows) {
  const batches = []
  let part = []
  for (const row of rows) {
    const next = [...part,row]
    const message = wechatMessage(mode,next)
    if (byteLength(message[message.msgtype].content) <= messageLimit(mode)) part = next
    else { batches.push(part); part = [row] }
  }
  if (part.length) batches.push(part)
  return batches
}

