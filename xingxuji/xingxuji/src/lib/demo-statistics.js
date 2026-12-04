import { daysApart, habitFrequency, habitMonthProgress, habitStreak } from '../components/habits/progress.js'
import { localDate, monthStart, parseDate, shiftDays, weekStart } from './dates.js'
import { habitWindowState, shanghaiClock } from './habits.js'

// Offline demo only. Signed-in accounts call the database RPCs in data.js.
const lifeKinds = new Set(['book', 'exercise', 'movie', 'trip', 'social'])
const calendarKinds = new Set(['focus', 'habit', 'checkin', ...lifeKinds])
const deadlineKinds = { countdown: 'countdown', book: 'bookFinished', trip: 'tripEnded' }
const emptyPeriod = () => ({ totalSec: 0, countupSec: 0, countdownSec: 0 })

export function demoFocusStats(rows) {
  const today = localDate()
  const currentDate = parseDate(today)
  const firstOfWeek = localDate(weekStart(currentDate))
  const firstOfMonth = localDate(monthStart(currentDate))
  const periods = { today: emptyPeriod(), week: emptyPeriod(), month: emptyPeriod(), all: emptyPeriod() }
  const pomodoro = { completed: 0, planned: 0, rate: 0 }
  const daily = new Map()
  for (const row of rows) {
    if (row.kind !== 'focus' || row.is_archived) continue
    const date = row.record_date
    const modeKey = row.mode === 'countup' ? 'countupSec' : 'countdownSec'
    const ranges = [periods.all]
    if (date <= today && date >= firstOfWeek) ranges.push(periods.week)
    if (date <= today && date >= firstOfMonth) ranges.push(periods.month)
    if (date === today) ranges.push(periods.today)
    for (const period of ranges) {
      period.totalSec += row.duration_sec
      period[modeKey] += row.duration_sec
    }
    daily.set(date, (daily.get(date) ?? 0) + row.duration_sec)
    if (row.planned_sec > 0) {
      pomodoro.planned++
      if (row.is_completed) pomodoro.completed++
    }
  }
  if (pomodoro.planned) pomodoro.rate = pomodoro.completed / pomodoro.planned
  const trend = (start, length) => Array.from({ length }, (_, offset) => {
    const date = localDate(shiftDays(start, offset))
    return { date, durationSec: daily.get(date) ?? 0 }
  })
  return {
    today, periods, pomodoro,
    weekTrend: trend(shiftDays(currentDate, -6), 7),
    monthTrend: trend(parseDate(firstOfMonth), currentDate.getUTCDate()),
  }
}

function newestFirst(left, right) {
  return Date.parse(right.created_at) - Date.parse(left.created_at) || right.id.localeCompare(left.id)
}

export function demoDashboardActivity(rows, diaryEvents = [], today = localDate()) {
  return [...rows.filter(row => !row.is_archived && (row.kind === 'task' ? row.plan_date : row.record_date) === today), ...diaryEvents].sort(newestFirst)
}

export function demoDashboardStats(rows, page, pageSize, diaryEvents = []) {
  const focus = demoFocusStats(rows)
  const todayCreated = demoDashboardActivity(rows, diaryEvents, focus.today)
  return {
    focus,
    checkinCount: todayCreated.filter(row => row.kind === 'checkin').length,
    newRecords: todayCreated.filter(row => lifeKinds.has(row.kind)).length,
    recent: todayCreated.slice((page - 1) * pageSize, page * pageSize),
    recentTotal: todayCreated.length,
  }
}

function lastDayOfMonth(first) {
  const date = parseDate(first)
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 12))
}

export function demoExerciseStats(rows, month) {
  const first = month.slice(0, 7) + '-01'
  const lastDay = lastDayOfMonth(first).getUTCDate()
  const buckets = Array.from({ length: Math.ceil(lastDay / 7) }, (_, index) => ({
    from: localDate(shiftDays(parseDate(first), index * 7)),
    to: localDate(shiftDays(parseDate(first), Math.min(index * 7 + 6, lastDay - 1))),
    durationSec: 0,
  }))
  const result = { count: 0, durationSec: 0, distance: 0, buckets }
  for (const row of rows) {
    if (row.kind !== 'exercise' || row.is_archived || row.record_date.slice(0, 7) !== first.slice(0, 7)) continue
    result.count++
    result.durationSec += row.duration_sec
    result.distance += Number(row.payload?.distance) || 0
    buckets[Math.floor((Number(row.record_date.slice(-2)) - 1) / 7)].durationSec += row.duration_sec
  }
  result.distance = Number(result.distance.toFixed(2))
  return result
}

export function demoHabitStats(rows, month, selected, ids) {
  const today = localDate()
  const first = month.slice(0, 7) + '-01'
  const last = localDate(lastDayOfMonth(first))
  const result = {}
  const active = rows.filter(row => !row.is_archived)
  for (const habit of active.filter(row => row.kind === 'habit' && ids.includes(row.id))) {
    const checkins = active.filter(row => row.kind === 'checkin' && row.parent_id === habit.id)
    const dates = new Set(checkins.filter(row => row.record_date <= today).map(row => row.record_date))
    let longestStreak = 0
    let run = 0
    let previous = null
    for (const date of [...dates].sort()) {
      run = previous && daysApart(previous, date) === 1 ? run + 1 : 1
      longestStreak = Math.max(longestStreak, run)
      previous = date
    }
    const monthly = checkins.filter(row => row.record_date >= first && row.record_date <= last)
    const days = monthly.length
    const expected = habitMonthProgress(habit, dates, first, last).goal
    const onTime = checkins.filter(row => row.is_on_time === true).length
    const late = checkins.filter(row => row.is_on_time === false).length
    const checkin = checkins.find(row => row.record_date === selected)
    result[habit.id] = {
      frequency: habitFrequency(habit),
      progress: {
        completed: days, goal: expected, days, expected,
        ontimeDays: monthly.filter(row => row.is_on_time === true).length,
        lateDays: monthly.filter(row => row.is_on_time === false).length,
        percent: expected ? Math.round(days * 100 / expected) : 0,
      },
      streak: habitStreak(dates, today),
      longestStreak,
      onTimeRate: checkins.length ? Math.round(onTime * 100 / checkins.length) : 0,
      punctuality: { onTime, late, total: checkins.length },
      checkinId: checkin?.id ?? null,
      checkin: checkin ? Object.fromEntries([
        'id', 'notes', 'check_time', 'is_on_time', 'status', 'check_window_start', 'check_window_end',
      ].map(key => [key, checkin[key] ?? null])) : null,
    }
  }
  return result
}

function forEachCalendarPoint(rows, from, to, visit) {
  function add(row, calendarDate, calendarKind) {
    if (calendarDate && calendarDate >= from && calendarDate <= to) visit(row, calendarDate, calendarKind)
  }
  for (const row of rows) {
    if (row.is_archived) continue
    const sameDay = row.end_date === row.record_date
    if (calendarKinds.has(row.kind) && !(row.kind === 'task' && sameDay)) add(row, row.record_date, row.kind)
    if (deadlineKinds[row.kind] && !(sameDay && ['book', 'trip'].includes(row.kind))) {
      add(row, row.end_date, deadlineKinds[row.kind])
    }
  }
}

export function demoCalendarStats(rows, from, to, now = new Date()) {
  const days = new Map()
  function dayStats(date) {
    if (!days.has(date)) days.set(date, { date, count: 0, checkins: { onTime: 0, late: 0, ordinary: 0, missed: 0 } })
    return days.get(date)
  }
  forEachCalendarPoint(rows, from, to, (row, date, kind) => {
    const stats = dayStats(date)
    stats.count++
    if (kind !== 'checkin') return
    if (row.status === 'on_time') stats.checkins.onTime++
    else if (row.status === 'late') stats.checkins.late++
    else stats.checkins.ordinary++
  })

  const today = localDate(now)
  if (today >= from && today <= to) {
    // An individually archived check-in still occupies the habit's unique date slot.
    const checked = new Set(rows.filter(row => row.kind === 'checkin' && row.record_date === today).map(row => row.parent_id))
    const clock = shanghaiClock(now)
    for (const row of rows) {
      if (row.kind !== 'habit' || row.is_archived || row.record_date > today || checked.has(row.id)
        || !row.check_window_start || !row.check_window_end) continue
      if (habitWindowState(row, today, today, clock) === 'missed') dayStats(today).checkins.missed++
    }
  }
  return [...days.values()].sort((first, second) => first.date.localeCompare(second.date))
}

export function demoCalendarRows(rows, from, to) {
  const events = []
  forEachCalendarPoint(rows, from, to, (row, calendarDate, calendarKind) => {
    events.push({ ...row, calendarDate, calendarKind })
  })
  return events.sort(newestFirst)
}
