import { localDate } from './dates.js'

export const TASK_DRAG_TYPE = 'application/x-xingxuji-task'
export const priorities = { low: '低', normal: '普通', high: '高' }
export const taskIsComplete = task => task.is_completed ?? (task.status === 'done' || task.status === 'completed')
export function taskState(task) {
  if (task.status === 'abandoned') return '已放弃'
  if (taskIsComplete(task)) return '已完成'
  return '待完成'
}
const priorityOrder = { high: 0, normal: 1, low: 2 }

export function normalizeTask(entry) {
  const done = entry.status === 'done' || entry.status === 'completed'
  return {
    kind: 'task', id: entry.id,
    title: entry.title, subject: entry.subject ?? entry.payload?.subject ?? entry.tags?.join('、') ?? '',
    plan_date: 'plan_date' in entry ? entry.plan_date : entry.end_date ?? entry.record_date,
    status: done ? 'done' : entry.status === 'abandoned' ? 'abandoned' : 'pending',
    is_completed: done, calendar_date: entry.calendar_date ?? null,
    remind_time: entry.remind_time ?? null,
    priority: entry.priority ?? entry.payload?.priority ?? 'normal',
    note: entry.note ?? entry.notes ?? '', linked_study_id: entry.linked_study_id ?? null,
    completed_at: done ? (entry.completed_at ?? entry.updated_at ?? entry.created_at) : null,
    is_archived: entry.is_archived ?? Boolean(entry.archived_at),
    created_at: entry.created_at, updated_at: entry.updated_at ?? entry.created_at,
    created_record_date: localDate(new Date(entry.created_at)),
  }
}

export function taskBackupRecord(task) {
  return {
    ...task,
    record_date: task.plan_date, end_date: null, duration_sec: 0, planned_sec: 0,
    mode: 'countdown', is_completed: false, end_reason: 'manual', archived_at: null,
    status: task.status === 'done' ? 'completed' : task.status,
    notes: task.note ?? '', tags: task.subject ? [task.subject] : [], parent_id: null, payload: {},
  }
}

function matches(task, group, date) {
  if (group === 'archived') return task.is_archived
  if (task.is_archived) return false
  if (group === 'day') return task.plan_date === date
  if (task.status !== 'pending') return false
  if (group === 'today') return task.plan_date === date
  if (group === 'overdue') return Boolean(task.plan_date && task.plan_date < date)
  if (group === 'future') return task.plan_date == null || task.plan_date > date
  return false
}

export function localTaskPage(rows, group, date, page, size) {
  const tasks = rows.filter(row => row.kind === 'task' && matches(row, group, date)).sort((a, b) =>
    (a.plan_date ?? '9999-12-31').localeCompare(b.plan_date ?? '9999-12-31') || Number(a.status === 'done') - Number(b.status === 'done')
    || (group === 'day' ? 0 : priorityOrder[a.priority] - priorityOrder[b.priority])
    || Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id))
  const selected = tasks.slice((page - 1) * size, page * size)
  const sums = new Map(selected.map(task => [task.id, 0]))
  for (const row of rows) {
    if (row.kind === 'focus' && !row.is_archived && sums.has(row.task_id)) sums.set(row.task_id, sums.get(row.task_id) + row.duration_sec)
  }
  return { total: tasks.length, rows: selected.map(task => ({ ...task, focus_sec: sums.get(task.id) })) }
}

export function localTaskMarks(rows, from, to) {
  const marks = new Map()
  for (const row of rows) {
    if (row.kind !== 'task' || row.is_archived || !row.plan_date || row.plan_date < from || row.plan_date > to) continue
    if (!marks.has(row.plan_date)) marks.set(row.plan_date, { date: row.plan_date, total: 0, pending: 0, done: 0 })
    const mark = marks.get(row.plan_date)
    mark.total++
    if (row.status === 'pending') mark.pending++
    if (row.is_completed) mark.done++
  }
  return [...marks.values()].sort((a, b) => a.date.localeCompare(b.date))
}

export function refreshLinkedStudy(rows, taskId) {
  const task = rows.find(row => row.kind === 'task' && row.id === taskId)
  if (!task) return
  const latest = rows.filter(row => row.kind === 'focus' && row.task_id === taskId).sort((a, b) =>
    Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id))[0]
  task.linked_study_id = latest?.id ?? null
}
