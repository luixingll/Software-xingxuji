import calendar from 'lunar-javascript'
import { localDate, parseDate } from '../lib/dates.js'

const { Solar, Lunar, LunarYear, LunarUtil } = calendar
export const lunarMonthLabel = month => `${month < 0 ? '闰' : ''}${LunarUtil.MONTH[Math.abs(month)]}月`
export const lunarDayLabel = day => LunarUtil.DAY[day]
export const leapMonth = year => LunarYear.fromYear(year).getLeapMonth()
export const lunarDays = (year, month) => LunarYear.fromYear(year).getMonth(month)?.getDayCount() ?? 0
const iso = (year, month, day) => `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
const parts = value => value.split('-').map(Number)
const leapYear = year => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)

export function toSolar(type, fields, year) {
  if (!fields) return null
  if (type === 'lunar') {
    const actualYear = Number(year ?? fields.lunar_year ?? fields.lunarYear)
    let month = Number(fields.lunar_month ?? fields.lunarMonth)
    const day = Number(fields.lunar_day ?? fields.lunarDay)
    if (fields.lunar_is_leap || fields.isLeap) month = -Math.abs(month)
    if (!Number.isInteger(actualYear) || actualYear < 1 || actualYear > 9999 || !Number.isInteger(month)
      || !month || Math.abs(month) > 12 || day < 1 || day > 30 || !Number.isInteger(day)) return null
    if (month < 0 && leapMonth(actualYear) !== -month) {
      if (fields.leap_only) return null
      month = -month
    }
    return Lunar.fromYmd(actualYear, month, Math.min(day, lunarDays(actualYear, month))).getSolar().toYmd()
  }
  const source = typeof fields === 'string' ? fields : fields.solar_date
  if (!source || !/^\d{4}-\d{2}-\d{2}$/.test(source)) return null
  const [initial, month, day] = parts(source)
  const target = year ?? initial
  const result = iso(target, month, month === 2 && day === 29 && !leapYear(target) && year != null ? 28 : day)
  const parsed = parseDate(result)
  return Number.isFinite(+parsed) && localDate(parsed) === result ? result : null
}

export function toLunar(solarDate) {
  const valid = toSolar('solar', solarDate)
  if (!valid) return null
  const lunar = Solar.fromYmd(...parts(valid)).getLunar()
  const signedMonth = lunar.getMonth()
  const lunarDay = lunar.getDay()
  return { lunarYear: lunar.getYear(), lunarMonth: Math.abs(signedMonth), lunarDay, isLeap: signedMonth < 0,
    label: lunarMonthLabel(signedMonth) + lunarDayLabel(lunarDay) }
}

export function dateFields(solarDate, metadata, repeatType = 'once') {
  const record = metadata?.date_type === 'lunar' ? metadata
    : { date_type: 'solar', solar_date: solarDate, lunar_year: null, lunar_month: null, lunar_day: null, lunar_is_leap: 0,
      ...(metadata?.month_day_only ? { month_day_only: true } : {}) }
  const date = toSolar(record.date_type, record)
  return date ? { ...record, solar_date: date, repeat_type: repeatType } : null
}

export function formatDate(record, style = 'both') {
  const data = typeof record === 'string' ? { solar_date: record } : record
  if (!data?.solar_date) return ''
  if (style === 'solar') return data.solar_date
  const lunar = data.date_type === 'lunar'
    ? lunarMonthLabel(data.lunar_is_leap ? -data.lunar_month : data.lunar_month) + lunarDayLabel(data.lunar_day)
    : toLunar(data.solar_date)?.label
  return style === 'lunar' ? `农历 ${lunar}` : `农历 ${lunar} · 公历 ${data.solar_date}`
}

export function displayDate(day, calendarFields) {
  return calendarFields?.date_type === 'lunar' && calendarFields.solar_date === day ? formatDate(calendarFields) : day
}

export const daysBetween = (from, to) => (parseDate(to) - parseDate(from)) / 86400000

export function nextOccurrence(record, fromDate = localDate()) {
  if (!record) return null
  const date = toSolar(record.date_type, record)
  if (!date) return null
  if (record.repeat_type !== 'yearly' || date >= fromDate && !record.month_day_only) {
    return { date, days: daysBetween(fromDate, date) }
  }
  const startYear = record.date_type === 'lunar' ? toLunar(fromDate).lunarYear : parts(fromDate)[0]
  for (let year = startYear; year <= startYear + 200; year++) {
    const next = toSolar(record.date_type, record, year)
    if (next && next >= fromDate) return { date: next, days: daysBetween(fromDate, next) }
  }
  return null
}

export function matchesDateBirthday(birthday, today = localDate()) {
  const record = typeof birthday === 'string' ? dateFields(birthday, null, 'yearly') : birthday
  if (!record || record.solar_date > today && !record.month_day_only) return false
  return nextOccurrence({ ...record, repeat_type: 'yearly' }, today)?.date === today
}

export function yearMonthLabel(month) {
  const [year, number] = parts(month)
  return `${year}年${number}月`
}

export function rememberedMonth(key, today = localDate()) {
  try {
    const month = localStorage.getItem(key)
    if (month && /^\d{4}-\d{2}-01$/.test(month) && toSolar('solar', month)
      && Math.abs(parts(month)[0] - parts(today)[0]) <= 10) return month
  } catch {
    // The calendar remains usable without persistent storage.
  }
  return today.slice(0, 7) + '-01'
}

export function rememberMonth(key, month) {
  try {
    if (month) localStorage.setItem(key, month)
    else localStorage.removeItem(key)
  } catch {
    // The calendar remains usable without persistent storage.
  }
}
