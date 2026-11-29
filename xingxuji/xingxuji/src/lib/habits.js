import { localDate, RECORD_TIME_ZONE } from './dates.js'

const clockFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: RECORD_TIME_ZONE, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
})
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?$/

export function shanghaiClock(date = new Date()) {
  return `${clockFormatter.format(date)}.${String(date.getMilliseconds()).padStart(3, '0')}`
}

export function formatCheckTime(value) {
  if (!value) return ''
  const instant = new Date(value)
  return Number.isNaN(instant.getTime()) ? '' : shanghaiClock(instant).slice(0, 5)
}

function normalizeClock(value) {
  if (value == null || value === '') return null
  if (typeof value !== 'string' || !timePattern.test(value)) throw new Error('请输入有效的打卡时间。')
  return value.length === 5 ? `${value}:00` : value
}

function timeMicroseconds(time) {
  const [hour, minute, seconds = '00'] = time.split(':')
  const [second, fraction = ''] = seconds.split('.')
  return ((Number(hour) * 60 + Number(minute)) * 60 + Number(second)) * 1_000_000 + Number(fraction.padEnd(6, '0'))
}

export function normalizeHabitWindow(start, end) {
  const check_window_start = normalizeClock(start)
  const check_window_end = normalizeClock(end)
  if (Boolean(check_window_start) !== Boolean(check_window_end)) throw new Error('请同时设置打卡开始和结束时间。')
  if (check_window_start && timeMicroseconds(check_window_start) > timeMicroseconds(check_window_end)) {
    throw new Error('打卡结束时间不能早于开始时间。')
  }
  return { check_window_start, check_window_end }
}

export function habitWindowState(habit, selectedDate, today = localDate(), clock = shanghaiClock()) {
  if (selectedDate !== today || !habit.check_window_end) return 'pending'
  return timeMicroseconds(clock) > timeMicroseconds(habit.check_window_end) ? 'missed' : 'pending'
}

// The online check-in RPC uses the database clock; this is the offline equivalent only.
export function classifyDemoHabitCheckin(habit, date, now = new Date()) {
  const window = normalizeHabitWindow(habit.check_window_start, habit.check_window_end)
  const { check_window_start: start, check_window_end: end } = window
  const clock = timeMicroseconds(shanghaiClock(now))
  const is_on_time = start
    ? date === localDate(now) && clock >= timeMicroseconds(start) && clock <= timeMicroseconds(end)
    : null
  return { ...window, check_time: now.toISOString(), is_on_time, status: is_on_time === null ? null : is_on_time ? 'on_time' : 'late' }
}
