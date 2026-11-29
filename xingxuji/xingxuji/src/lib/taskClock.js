import { localDate, parseDate, shiftDays } from './dates.js'

export function startTaskClock(refresh, { now = () => new Date(), timers = window, visibility = document } = {}) {
  let timeout
  let active = true

  function schedule() {
    timers.clearTimeout(timeout)
    if (!active) return
    const current = now()
    const today = localDate(current)
    const tomorrow = localDate(shiftDays(parseDate(today), 1))
    // The project uses Asia/Shanghai dates on every device. Modern Shanghai civil time is UTC+08:00.
    const boundary = Date.parse(`${tomorrow}T00:00:05+08:00`)
    timeout = timers.setTimeout(() => {
      const date = localDate(now())
      if (date !== today) refresh(date)
      schedule()
    }, Math.max(1, boundary - current.getTime()))
  }

  function onVisible() {
    if (!visibility.hidden) {
      refresh(localDate(now()))
      schedule()
    }
  }

  refresh(localDate(now()))
  schedule()
  visibility.addEventListener('visibilitychange', onVisible)
  return () => {
    active = false
    timers.clearTimeout(timeout)
    visibility.removeEventListener('visibilitychange', onVisible)
  }
}
