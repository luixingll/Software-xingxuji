export const RECORD_TIME_ZONE = 'Asia/Shanghai'

const dateFormatter = new Intl.DateTimeFormat('en', {
  timeZone: RECORD_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
})

export function localDate(date = new Date()) {
  const parts = Object.fromEntries(dateFormatter.formatToParts(date).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function parseDate(iso) {
  return new Date(`${iso}T12:00:00Z`)
}

export function shiftDays(date, days) {
  const result = new Date(date)
  result.setUTCDate(result.getUTCDate() + days)
  return result
}

export function monthStart(date = new Date()) {
  return parseDate(`${localDate(date).slice(0, 7)}-01`)
}

export function weekStart(date = new Date()) {
  const day = parseDate(localDate(date))
  return shiftDays(day, -((day.getUTCDay() + 6) % 7))
}
