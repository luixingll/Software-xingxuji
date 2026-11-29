import { localDate } from './dates.js'
import { dateFields, daysBetween, formatDate, nextOccurrence, toSolar } from '../utils/chinadate.js'

export const importantDayTypes = {
  exam: '考试', anniversary: '纪念日', birthday: '生日', friend_birthday: '好友生日', festival: '节日', other: '其他',
}

export const importantDayCustomTypeLimit = 20

export function normalizeImportantDayCustomType(value) {
  return typeof value === 'string' ? Array.from(value.trim()).slice(0, importantDayCustomTypeLimit).join('') : ''
}

export function importantDayTypeLabel(entry) {
  const type = entry.type ?? 'other'
  if (type === 'other') return normalizeImportantDayCustomType(entry.payload?.custom_type) || importantDayTypes.other
  return importantDayTypes[type] ?? importantDayTypes.other
}

export const importantDayToday = localDate
export { daysBetween }
export const anniversaryInYear = (anchor, year) => toSolar('solar', anchor, year)
export const nextImportantDay = (anchor, today) => nextOccurrence(dateFields(anchor, null, 'yearly'), today).date
export const importantDayFields = entry => dateFields(entry.end_date, entry.payload?.calendar_date,
  entry.mode !== 'countup' && (entry.repeat_type ?? entry.payload?.calendar_date?.repeat_type ??
    entry.payload?.repeat_type) === 'yearly' ? 'yearly' : 'once')

export function importantDayMilestones(anchor, today) {
  const days = daysBetween(anchor, today)
  const years = Number(today.slice(0, 4)) - Number(anchor.slice(0, 4))
  const badges = []
  if ([100, 365, 1000].includes(days)) badges.push(`${days} 天`)
  if (years > 0 && anniversaryInYear(anchor, Number(today.slice(0, 4))) === today) badges.push(`${years} 周年`)
  return badges
}

export function describeImportantDay(entry, today) {
  const countup = entry.mode === 'countup'
  const fields = importantDayFields(entry) ?? dateFields(entry.end_date)
  const next = nextOccurrence(fields, today)
  const date = next?.date ?? fields.solar_date
  const days = countup ? daysBetween(date, today) : daysBetween(today, date)
  const group = !countup && days < 0 ? 'past' : 'current'
  const [month, day] = fields.solar_date.slice(5).split('-').map(Number)
  const calendarLabel = fields.date_type === 'lunar' ? formatDate(fields, 'lunar') : `${month}月${day}日`
  const label = countup ? (days === 0 ? '从今天开始' : days > 0 ? `已经 ${days} 天` : '尚未开始')
    : days === 0 ? '就是今天' : days > 0 ? `还有 ${days} 天` : '已结束'
  return { entry, date, days, group, countup, label, calendarLabel, milestones: countup ? importantDayMilestones(date, today) : [] }
}

function sortBucket(item) {
  if (item.days === 0) return 0
  if (item.group === 'past') return 3
  return item.countup ? 2 : 1
}

export function sortImportantDays(entries, today) {
  return entries.map(entry => describeImportantDay(entry, today)).sort((a, b) =>
    sortBucket(a) - sortBucket(b) || (a.countup !== b.countup ? Number(a.countup) - Number(b.countup)
      : a.countup || a.group === 'past' ? b.days - a.days : a.days - b.days) || a.entry.id.localeCompare(b.entry.id))
}

export function importantDayDateBounds(mode, today) {
  return mode === 'countup' ? { max: today } : { min: today }
}

export function allowedImportantDayDate(date, mode, today) {
  const bounds = importantDayDateBounds(mode, today)
  return Boolean(date) && (bounds.min ? date >= bounds.min : date <= bounds.max)
}

const weekday = new Intl.DateTimeFormat('zh-CN', { timeZone: 'UTC', weekday: 'long' })
export function importantDayDateLabel(date) {
  return `${date} ${weekday.format(new Date(`${date}T12:00:00Z`))}`
}
