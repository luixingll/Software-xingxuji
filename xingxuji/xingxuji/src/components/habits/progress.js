import { localDate, parseDate, shiftDays, weekStart } from '../../lib/dates.js'

export function daysApart(from, to) {
  const serial = value => Date.parse(value + 'T00:00:00Z') / 86_400_000
  return serial(to) - serial(from)
}

export function habitFrequency(habit) {
  const frequency = Number(habit.payload?.frequency)
  return Number.isInteger(frequency) && frequency >= 1 && frequency <= 7 ? frequency : 7
}

export function habitStreak(completed, today) {
  let date = parseDate(today)
  if (!completed.has(today)) date = shiftDays(date, -1)
  let count = 0
  while (completed.has(localDate(date))) {
    count++
    date = shiftDays(date, -1)
  }
  return count
}

export function habitMonthProgress(habit, completed, firstDay, lastDay) {
  const start = habit.record_date > firstDay ? habit.record_date : firstDay
  const archiveDate = habit.archived_at ? localDate(new Date(habit.archived_at)) : null
  const end = archiveDate && archiveDate < lastDay ? archiveDate : lastDay
  if (start > end) return { completed: 0, goal: 0, percent: 0 }

  const frequency = habitFrequency(habit)
  let credited = 0
  let goal = 0
  let week = weekStart(parseDate(start))
  while (localDate(week) <= end) {
    const weekStartDate = localDate(week)
    const weekEndDate = localDate(shiftDays(week, 6))
    const windowStart = start > weekStartDate ? start : weekStartDate
    const windowEnd = end < weekEndDate ? end : weekEndDate
    const goalForWeek = Math.ceil(frequency * (daysApart(windowStart, windowEnd) + 1) / 7)
    let checked = 0
    for (let date = parseDate(windowStart); localDate(date) <= windowEnd; date = shiftDays(date, 1)) {
      if (completed.has(localDate(date))) checked++
    }
    goal += goalForWeek
    credited += Math.min(checked, goalForWeek)
    week = shiftDays(week, 7)
  }

  return { completed: credited, goal, percent: goal ? Math.round(credited * 100 / goal) : 0 }
}
