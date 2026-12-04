import { localDate, parseDate, shiftDays } from './dates.js'
import { habitFrequency, daysApart } from '../components/habits/progress.js'

export const lifeKinds = { book: '阅读', exercise: '运动', movie: '观影', trip: '旅行', social: '情谊' }
export const lifeCount = life => Object.keys(lifeKinds).reduce((sum, kind) => sum + life[kind], 0)
export const totals = report => ({
  activity: report.activity, focus: report.focus.sec, habit: report.habit.count,
  life: lifeCount(report.life), diary: report.diary.count, wish: report.wish.fulfilled,
})
export function moveMonth(start, amount) {
  const date = parseDate(start.slice(0, 7) + '-01')
  date.setUTCMonth(date.getUTCMonth() + amount)
  return localDate(date)
}

function add(map, key, amount = 1) {
  if (key) map.set(key, (map.get(key) ?? 0) + amount)
}
const lex = (a, b) => a < b ? -1 : a > b ? 1 : 0
const ranked = map => [...map].sort(([a, n], [b, m]) => m - n || lex(a, b))
const first = map => ranked(map)[0]?.[0] ?? null
const percent = (n, d) => d ? Math.round(n * 100 / d) : null
const sum = (rows, field) => rows.reduce((n, row) => n + Number(row[field] ?? 0), 0)
function streak(dates) {
  let last, run = 0, best = 0
  for (const day of [...new Set(dates)].sort()) {
    run = last && daysApart(last, day) === 1 ? run + 1 : 1
    best = Math.max(best, run)
    last = day
  }
  return best || null
}

// Split incomplete weeks at month boundaries just as the habit panel does.
function expected(habit, start, end) {
  let date = parseDate(habit.record_date > start ? habit.record_date : start)
  const stop = parseDate(end)
  const frequency = habitFrequency(habit)
  let goal = 0
  while (date < stop) {
    const monthEnd = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
    const span = Math.min(7 - (date.getUTCDay() + 6) % 7, monthEnd - date.getUTCDate() + 1,
      (stop - date) / 86400000)
    goal += Math.ceil(span * frequency / 7)
    date = shiftDays(date, span)
  }
  return goal
}

export function localReviewPeriod(entries, diaryRows, wishes, start, annual) {
  const end = moveMonth(start, annual ? 12 : 1)
  const within = day => day >= start && day < end
  const habits = entries.filter(r => r.kind === 'habit' && !r.is_archived && r.record_date < end)
  const habitIds = new Set(habits.map(r => r.id))
  const rows = entries.filter(r => !r.is_archived && within(r.record_date) &&
    (Object.hasOwn(lifeKinds, r.kind) || r.kind === 'focus' || r.kind === 'checkin' && habitIds.has(r.parent_id)))
  const diary = diaryRows.filter(r => !r.is_archived && within(r.entry_date))
  const activity = new Map(), subjects = new Map(), people = new Map(), books = new Map(), cities = new Map(), tags = new Map()
  const series = Array(annual ? 12 : daysApart(start, end)).fill(0)
  const focus = rows.filter(r => r.kind === 'focus')
  const checks = rows.filter(r => r.kind === 'checkin')
  const datesByHabit = new Map()
  const life = { book: 0, finishedBooks: 0, exercise: 0, exerciseSec: 0, movie: 0, rating: null,
    trip: 0, cities: 0, social: 0, cost: null, person: null, topBook: null, topMovie: null, topCity: null }
  const ratings = []
  const moods = new Map()
  for (const r of rows) {
    add(activity, r.record_date)
    for (const tag of r.tags ?? []) add(tags, tag)
    if (Object.hasOwn(lifeKinds, r.kind)) life[r.kind]++
    switch (r.kind) {
      case 'focus':
        series[Number(r.record_date.slice(annual ? 5 : 8, annual ? 7 : 10)) - 1] += r.duration_sec
        add(subjects, r.payload?.subject?.trim() || r.tags?.[0], r.duration_sec)
        break
      case 'checkin':
        if (!datesByHabit.has(r.parent_id)) datesByHabit.set(r.parent_id, [])
        datesByHabit.get(r.parent_id).push(r.record_date)
        break
      case 'book':
        if (r.status === 'finished') { life.finishedBooks++; add(books, r.title) }
        break
      case 'exercise': life.exerciseSec += r.duration_sec; break
      case 'movie': {
        const rating = Number(r.payload?.rating)
        if (Number.isInteger(rating) && rating >= 1 && rating <= 5) ratings.push({ title: r.title, rating })
        break
      }
      case 'trip': add(cities, r.payload?.city?.trim() || r.title.split('·')[0].trim()); break
      case 'social':
        for (const name of r.people ?? []) add(people, name)
        if (r.cost != null) life.cost = Math.round(((life.cost ?? 0) + Number(r.cost)) * 100) / 100
        break
    }
  }
  Object.assign(life, { cities: cities.size, topCity: first(cities), person: first(people), topBook: first(books) })
  if (ratings.length) {
    life.rating = Math.round(sum(ratings, 'rating') / ratings.length * 10) / 10
    life.topMovie = ratings.sort((a, b) => b.rating - a.rating || lex(a.title, b.title))[0].title
  }
  for (const row of diary) { add(activity, row.entry_date); add(moods, row.mood) }
  const wish = { count: 0, made: 0, fulfilled: 0, rate: null, titles: [] }
  const fulfilled = []
  let cohort = 0
  for (const row of wishes.filter(r => !r.is_archived)) {
    const created = localDate(new Date(row.created_at))
    const finished = row.fulfilled_at && localDate(new Date(row.fulfilled_at))
    const made = within(created), done = finished && within(finished)
    if (!made && !done) continue
    wish.count++
    if (made) { wish.made++; add(activity, created) }
    if (done) { wish.fulfilled++; add(activity, finished); fulfilled.push(row); if (made) cohort++ }
  }
  wish.rate = percent(cohort, wish.made)
  wish.titles = fulfilled.sort((a, b) => Date.parse(b.fulfilled_at) - Date.parse(a.fulfilled_at) || lex(a.id, b.id))
    .slice(0, 5).map(r => r.title)
  const rates = habits.map(h => ({ title: h.title, rate: percent(datesByHabit.get(h.id)?.length ?? 0, expected(h, start, end)) }))
  const days = new Set(focus.map(r => r.record_date)).size, sec = sum(focus, 'duration_sec')
  const planned = focus.filter(r => r.planned_sec > 0), words = sum(diary, 'word_count')
  return {
    activity: [...activity.values()].reduce((a,b) => a+b, 0), activeDate: first(activity), series,
    focus: { count: focus.length, sec, days, average: days ? Math.round(sec / days) : null,
      longest: focus.reduce((best,r) => Math.max(best ?? 0,r.duration_sec), null),
      rate: percent(planned.filter(r => r.is_completed).length, planned.length), subject: first(subjects) },
    habit: { count: checks.length, rate: rates.length ? Math.round(sum(rates, 'rate') / rates.length) : null,
      onTime: percent(checks.filter(r => r.is_on_time === true).length, checks.length),
      streak: [...datesByHabit.values()].reduce((best, dates) => Math.max(best ?? 0, streak(dates)), null),
      best: rates.sort((a,b) => b.rate-a.rate || lex(a.title,b.title))[0]?.title ?? null,
      least: rates.sort((a,b) => a.rate-b.rate || lex(a.title,b.title))[0]?.title ?? null },
    life, diary: { count: diary.length, words, average: diary.length ? Math.round(words / diary.length) : null,
      streak: streak(diary.map(r => r.entry_date)), moods: Object.fromEntries(moods) },
    wish, tags: ranked(tags).slice(0, annual ? 10 : 5).map(([name,count]) => ({ name,count })),
  }
}
