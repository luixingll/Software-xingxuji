import { localDate, parseDate, shiftDays } from '../../supabase/functions/_shared/calendar.js'

export { RECORD_TIME_ZONE, localDate, parseDate, shiftDays, monthStart, weekStart } from '../../supabase/functions/_shared/calendar.js'

export function recentRecordRange(date = new Date()) {
  const today = localDate(date)
  return { dateFrom: localDate(shiftDays(parseDate(today), -29)), dateTo: today }
}

export function toDisplayMinutes(seconds = 0) {
  return Number((seconds / 60).toFixed(3))
}

export function minutesToSeconds(minutes) {
  return Math.round(Number(minutes) * 60)
}
