import { recordColumns } from '../repository/cloud/columns.js'
import { PAGE_SIZE } from './paging.js'
import { readArchive, writeArchive } from './archiveStorage.js'
import { invalidatePages } from './pageCache.js'
import { localArchiveReady } from '../repository/local/index.ts'
import { sqliteBookStatistics, sqliteCalendarDay, sqliteCalendarStatistics, sqliteDashboardActivity, sqliteDashboardSummary, sqliteEntryPage, sqliteExerciseStatistics, sqliteFocusGroups,
  sqliteFocusStatistics, sqliteHabitStats, sqliteRecordModuleOverview, sqliteSocialOverview, sqliteSocialTypeCounts, sqliteTaskMarks, sqliteTaskPage, sqliteTaskSummary } from '../repository/local/statistics.ts'
import { sqliteReview } from '../repository/local/reviewStatistics.ts'
import { supabase } from './supabase.js'
import { createBackup, mergeBackup, parseBackup } from './backup.js'
import { localDate, minutesToSeconds, parseDate, recentRecordRange, shiftDays } from './dates.js'
import {
  demoDashboardActivity, demoDashboardStats, demoFocusStats, demoExerciseStats, demoHabitStats, demoCalendarRows, demoCalendarStats,
} from './demo-statistics.js'
import { demoFocusHistory } from './focusHistory.js'
import { classifyDemoHabitCheckin, normalizeHabitWindow } from './habits.js'
import { normalizePhotoImages, photoBuckets, photoHttpUrl, photoLimits, photoPathMatches, recordPhotoImages } from './photoRecords.js'
import { discardRecordPhotos, flushPhotoCleanup, localRecordPhotoAvailable } from './photos.js'
import { exportLocalPhotoFiles, restoreLocalPhotoFiles } from './localPhotoBackup.js'
import { localTaskMarks, localTaskPage, normalizeTask, priorities, refreshLinkedStudy } from './taskRecords.js'
import { importantDayFields, importantDayTypes, sortImportantDays } from './importantDays.js'
import { dateFields, nextOccurrence } from '../utils/chinadate.js'
import { categoryField, matchesCategory } from './categories.js'
import { cleanSocialRecord, demoSocialOverview, socialTypes } from './socialRecords.js'
import { recordStatus } from './wanxiang.js'
import { diaryStorageKey, localDiaryActivity } from './diaryData.js'
import { wishlistStorageKey } from './wishlistData.js'
import { localReviewPeriod, moveMonth, totals } from './review.js'
import { notifyChanged, recordChangeEvent as events } from './recordChanges.js'
import { normalizeReminderClock } from '../../supabase/functions/_shared/notify-rules.js'

const entryFields = [
  'category_id',
  'id', 'kind', 'title', 'record_date', 'end_date', 'duration_sec',
  'mode', 'planned_sec', 'is_completed', 'end_reason', 'is_archived', 'created_record_date',
  'status', 'notes', 'tags', 'parent_id', 'archived_at', 'created_at', 'updated_at', 'payload',
  'check_window_start', 'check_window_end', 'check_time', 'is_on_time',
  'images', 'cover_url', 'poster_url', 'task_id',
]
const userFields = [
  'category_id',
  'id', 'kind', 'title', 'record_date', 'end_date', 'duration_sec', 'mode', 'planned_sec',
  'is_completed', 'end_reason', 'status', 'notes', 'tags', 'parent_id', 'payload',
]
const kinds = new Set(['focus', 'habit', 'checkin', 'countdown', 'book', 'exercise', 'movie', 'trip'])
const storageKey = 'xingxuji-demo-entries-v1'
export { PAGE_SIZE as RECORD_PAGE_SIZE }; const RECORD_PAGE_SIZE = PAGE_SIZE

export async function fetchReview(start, annual) {
  if (supabase) return checkedResponse(await supabase.rpc('review_report', { p_start: start, p_annual: annual }))
  if (localArchiveReady()) return sqliteReview(start, annual)
  const entries = demoRows()
  const diaries = JSON.parse(readArchive(diaryStorageKey) ?? '[]')
  const { wishes } = JSON.parse(readArchive(wishlistStorageKey) ?? '{"wishes":[]}')
  const period = day => localReviewPeriod(entries, diaries, wishes, day, annual)
  return { current: period(start), previous: totals(period(moveMonth(start, annual ? -12 : -1))) }
}

function shiftDate(offset) {
  return localDate(shiftDays(parseDate(localDate()), offset))
}

function defaultRow(entry) {
  const now = entry.check_time ?? new Date().toISOString()
  return {
    id: entry.id ?? crypto.randomUUID(), record_date: localDate(), end_date: null,
    duration_sec: 0, mode: 'countdown', planned_sec: 0, is_completed: false, end_reason: 'manual',
    status: null, notes: '', tags: [], parent_id: null, is_archived: false, archived_at: null,
    check_window_start: null, check_window_end: null, check_time: null, is_on_time: null,
    created_at: now, updated_at: now, payload: {}, ...entry,
  }
}

function normalizeDemoRow(entry) {
  if (entry.kind === 'task') return normalizeTask({ ...entry, record_date: entry.record_date ?? entry.entry_date })
  const { entry_date, duration, duration_min, ...row } = entry
  const creationDay = localDate(new Date(row.created_at))
  if (!row.record_date) row.record_date = row.kind === 'focus' ? creationDay : (entry_date ?? creationDay)
  row.created_record_date = creationDay
  row.duration_sec ??= minutesToSeconds(duration_min ?? duration ?? 0)
  row.is_archived ??= Boolean(row.archived_at)
  row.is_completed ??= row.kind === 'focus'
  row.end_reason ??= row.kind === 'focus' ? 'auto' : 'manual'
  if (['book','movie','trip'].includes(row.kind)) row.status = recordStatus(row.kind,row.status)
  if (row.kind === 'checkin') {
    row.check_time ??= row.created_at
    if (!row.check_window_start) Object.assign(row, { status: null, is_on_time: null })
  }
  return defaultRow(row)
}

function createDemoRows() {
  const rows = []
  const add = (offset, entry, hour = 10) => {
    const day = shiftDate(offset)
    const now = new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+08:00`)
    const stamp = new Date(Math.min(now.getTime(), Date.now())).toISOString()
    const row = normalizeDemoRow({ id: crypto.randomUUID(), record_date: day, created_at: stamp, updated_at: stamp, ...entry })
    rows.push(row)
    return row.id
  }

  const study = ['复习数据结构', '阅读设计笔记', '完成日语练习', '整理课程提纲', '撰写读书随笔']
  const subjects = ['计算机', '设计', '语言', '通识', '阅读']
  const minutes = [85, 30, 125, 64, 39, 106, 45, 135, 20, 65, 88, 35, 105, 46, 72, 115, 35, 76]
  minutes.forEach((duration, index) => {
    const subject = subjects[index % subjects.length]
    const mode = index % 4 ? 'countdown' : 'countup'
    const duration_sec = minutesToSeconds(duration)
    add(-index, {
      kind: 'focus', title: study[index % study.length], duration_sec, mode,
      planned_sec: mode === 'countdown' ? duration_sec : 0, is_completed: true,
      end_reason: mode === 'countdown' ? 'auto' : 'manual', tags: [subject], payload: { subject },
    }, 9)
  })
  add(-2, { kind: 'task', title: '完成一篇英文精读', tags: ['英语'], status: 'pending', end_date: shiftDate(1) })
  add(-1, { kind: 'task', title: '整理本周学习笔记', tags: ['复盘'], status: 'pending', end_date: shiftDate(3) })
  add(-3, { kind: 'task', title: '梳理统计学章节', tags: ['数学'], status: 'completed' })

  const habits = [
    { title: '阅读20分', frequency: 7, dates: [0, -1, -2, -3, -5, -6, -8, -9, -10, -11, -12] },
    { title: '写三行日记', frequency: 7, dates: [0, -1, -2, -3, -4, -6, -7, -8] },
    { title: '户外慢跑', frequency: 3, dates: [-1, -4, -6, -9, -12] },
  ]
  habits.forEach(({ title, frequency, dates }) => {
    const parent_id = add(-20, { kind: 'habit', title, payload: { frequency } })
    dates.forEach(offset => add(offset, { kind: 'checkin', title, parent_id }, 11))
  })
  add(-4, { kind: 'countdown', title: '读书分享会', end_date: shiftDate(12) })
  add(-6, { kind: 'countdown', title: '冬日短途旅行', end_date: shiftDate(27) })

  add(0, { kind: 'book', title: '山茶文具店', status: 'reading', tags: ['小说', '治愈'], notes: '在镰仓细小的日常里，重新发现书信的分量。', payload: { author: '小川糸', cover: '', progress: 65, rating: 4 } }, 15)
  add(-7, { kind: 'book', title: '悉达多', status: 'finished', tags: ['文学'], end_date: shiftDate(-3), payload: { author: '赫尔曼·黑塞', cover: '', progress: 100, rating: 5 } })
  add(-13, { kind: 'book', title: '寂静的春天', status: 'paused', tags: ['自然'], payload: { author: '蕾切尔·卡森', cover: '', progress: 30, rating: 0 } })
  add(0, { kind: 'exercise', title: '慢跑', duration_sec: 2100, tags: ['户外'], notes: '气温刚好，试着把步伐放轻。', payload: { distance: 5, calories: 285 } }, 13)
  add(-3, { kind: 'exercise', title: '力量训练', duration_sec: 2520, tags: ['力量'], payload: { distance: null, calories: 212 } })
  add(-6, { kind: 'exercise', title: '健走', duration_sec: 3360, tags: ['户外'], payload: { distance: 4.2, calories: 220 } })
  add(-1, { kind: 'movie', title: '完美的日子', tags: ['电影', '日常'], notes: '树影随风摇晃，平凡的日子也有自己的光。', payload: { director: '维姆·文德斯', rating: 5, rewatch: false } }, 20)
  add(-8, { kind: 'movie', title: '步履不停', tags: ['家庭'], payload: { director: '是枝裕和', rating: 5, rewatch: true } })
  add(-5, { kind: 'trip', title: '杭州 · 西湖', end_date: shiftDate(-3), tags: ['城市漫游'], notes: '远处湖面有雾，风比想象中轻。', payload: { companions: '朋友', itinerary: '从苏堤到南山路，傍晚在湖边坐了一会儿。', images: [] } })
  add(-40, { kind: 'trip', title: '泉州', end_date: shiftDate(-38), tags: ['周末旅行'], payload: { companions: '独行', itinerary: '开元寺、西街、海边。', images: [] } })
  return rows
}

function demoRows() {
  const saved = readArchive(storageKey)
  if (saved !== null) {
    const rows = JSON.parse(saved)
    const missingIds = rows.filter(row => row.kind === 'task' && !row.id)
    for (const row of missingIds) row.id = crypto.randomUUID()
    if (missingIds.length) void writeArchive(storageKey, JSON.stringify(rows))
    return rows.map(normalizeDemoRow)
  }
  const rows = createDemoRows()
  void writeArchive(storageKey, JSON.stringify(rows))
  return rows
}

export function localActiveRecordCount() {
  return demoRows().filter(row => !row.is_archived).length
}

async function storeDemo(rows, kind, version) {
  await writeArchive(storageKey, JSON.stringify(rows), version)
  notifyChanged(kind)
}

let lastCloudRefresh = 0
export function subscribeEntries(callback, { visibility = true, poll = true } = {}) {
  const refreshOnVisible = () => {
    if (document.hidden) return
    if (supabase && Date.now()-lastCloudRefresh >= 1_000) {
      lastCloudRefresh = Date.now()
      invalidatePages()
    }
    callback()
  }
  const refreshOnStorage = event => {
    if (event.key === storageKey || event.key === diaryStorageKey) callback()
  }
  if (supabase && poll) window.addEventListener('online', refreshOnVisible)
  window.addEventListener(events, callback)
  window.addEventListener('storage', refreshOnStorage)
  if (visibility) document.addEventListener('visibilitychange', refreshOnVisible)
  return () => {
    if (supabase && poll) window.removeEventListener('online', refreshOnVisible)
    window.removeEventListener(events, callback)
    window.removeEventListener('storage', refreshOnStorage)
    if (visibility) document.removeEventListener('visibilitychange', refreshOnVisible)
  }
}

function compareRows(a, b, field, ascending) {
  const aValue = a[field]
  const bValue = b[field]
  if (aValue === null && bValue !== null) return 1
  if (aValue !== null && bValue === null) return -1
  const result = String(aValue ?? '').localeCompare(String(bValue ?? '')) || a.id.localeCompare(b.id)
  return ascending ? result : -result
}

function checkedResponse({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

function queryEntries(options, { start, size, count = false }) {
  const defaults = recentRecordRange()
  const { kind, archive, dateFrom = defaults.dateFrom, dateTo = defaults.dateTo, search, status, parentId, order } = options
  const field = 'record_date'
  const archived = archive === 'archived'
  const ascending = order === 'asc'
  if (Array.isArray(kind) && !kind.length) return { data: [], count: 0 }

  if (localArchiveReady()) return sqliteEntryPage({ kind,categoryId:options.categoryId,dateFrom,dateTo,search,status,parentId,archived,ascending }, start,size)
  if (!supabase) {
    const term = search?.trim().toLowerCase()
    const matching = demoRows().filter(row => {
      const value = row[field]
      return (!kind || (Array.isArray(kind) ? kind.includes(row.kind) : row.kind === kind))
        && matchesCategory(row.kind,row,options.categoryId)
        && row.is_archived === archived
        && (!dateFrom || (value && value >= dateFrom))
        && (!dateTo || (value && value <= dateTo))
        && (!status || (recordStatus(row.kind,row.status) ?? row.status) === status)
        && (!parentId || row.parent_id === parentId)
        && (!term || `${row.title} ${row.notes} ${JSON.stringify(row.payload)}`.toLowerCase().includes(term))
    })
    matching.sort((a, b) => compareRows(a, b, field, ascending))
    return { data: matching.slice(start, start + size), count: matching.length }
  }

  const columns = entryFields.join(',')
  let query = supabase.from('entries').select(columns, count ? { count: 'exact' } : undefined)
  if (Array.isArray(kind)) query = query.in('kind', kind)
  else if (kind) query = query.eq('kind', kind)
  query = query.eq('is_archived', archived)
  if (dateFrom) query = query.gte(field, dateFrom)
  if (dateTo) query = query.lte(field, dateTo)
  if (options.categoryId) query=query.eq('category_id',options.categoryId)
  if (status) query = query.eq('status', status)
  if (parentId) query = query.eq('parent_id', parentId)
  if (search?.trim()) {
    const term = search.trim().replace(/[\\%_*]/g, '\\$&')
    query = query.ilike('search_text', `%${term}%`)
  }
  return query.order(field, { ascending, nullsFirst: false }).order('id', { ascending }).range(start, start + size - 1)
}

export async function listEntries(options = {}) {
  const page = Math.max(1, Math.floor(Number(options.page)) || 1)
  const size = RECORD_PAGE_SIZE
  const result = await queryEntries(options, { start: (page - 1) * size, size, count: true })
  if (page > 1 && result.error?.code === 'PGRST103') {
    const first = await queryEntries(options, { start: 0, size: 1, count: true })
    checkedResponse(first)
    return { rows: [], total: first.count ?? 0 }
  }
  return { rows: checkedResponse(result), total: result.count ?? 0 }
}

export async function listFocusGroups(options = {}) {
  const defaults = recentRecordRange()
  const { dateFrom = defaults.dateFrom, dateTo = defaults.dateTo, search = '', archive } = options
  const archived = archive === 'archived'
  const page = Math.max(1, Math.floor(Number(options.page)) || 1)
  if (localArchiveReady()) return sqliteFocusGroups({ dateFrom,dateTo,search,archived,page,size:RECORD_PAGE_SIZE })
  if (!supabase) {
    return demoFocusHistory(demoRows(), { dateFrom, dateTo, search, archived, page, size: RECORD_PAGE_SIZE })
  }
  return checkedResponse(await supabase.rpc('focus_history_groups', {
    p_from: dateFrom || null, p_to: dateTo || null, p_query: search, p_archived: archived, p_page: page,
  }))
}

async function importantDayRows(archived) {
  if (!supabase) return demoRows().filter(row => row.kind === 'countdown' && row.is_archived === archived && row.end_date)
  const rows = []
  const size = 200
  for (let start = 0; ; start += size) {
    const batch = checkedResponse(await supabase.from('entries').select('id,title,end_date,mode,repeat_type,type,payload,notes,is_archived,created_at')
      .eq('kind', 'countdown').eq('is_archived', archived).order('id').range(start, start + size - 1))
    rows.push(...batch)
    if (batch.length < size) return rows
  }
}

export async function listImportantDays(today, archived, group, page = 1) {
  const rows = await importantDayRows(archived)
  const matches = sortImportantDays(rows, today).filter(item => group === 'all' || item.group === group)
  return { total: matches.length, rows: matches.slice((page - 1) * RECORD_PAGE_SIZE, page * RECORD_PAGE_SIZE).map(item => item.entry) }
}

export async function importantDaysInRange(from, to) {
  if (!from || !to) return []
  return (await importantDayRows(false)).flatMap(entry => {
    const fields = importantDayFields(entry)
    const occurrence = fields && nextOccurrence(fields, from)
    return occurrence?.date >= from && occurrence.date <= to ? [{ date: occurrence.date, entry }] : []
  }).sort((a,b) => a.entry.created_at.localeCompare(b.entry.created_at))
}

export async function readEntry(id, kind) {
  if (!supabase) return demoRows().find(row => row.id === id && row.kind === kind) ?? null
  return checkedResponse(await supabase.from('entries').select(entryFields.join(',')).eq('id', id).eq('kind', kind).maybeSingle())
}

export async function socialOverview({ date = localDate(), type = '', person = '', archived = false, monthOnly = false, categoryId=null,dateFrom = null, dateTo = null, page = 1 } = {}) {
  const options = { date, type, person, archived,categoryId,monthOnly, dateFrom, dateTo, page }
  if (localArchiveReady()) return sqliteSocialOverview(options)
  if (!supabase) return demoSocialOverview(demoRows().filter(row=>matchesCategory('social',row,categoryId)), options, RECORD_PAGE_SIZE)
  return checkedResponse(await supabase.rpc('social_overview_filtered', { p_category_id:categoryId,
    p_today: date, p_type: type || null, p_person: person || null, p_archived: archived, p_month_only: monthOnly, p_page: page,
    p_from:dateFrom,p_to:dateTo,
  }))
}

export async function socialTypeCounts({ person = '', archived = false, dateFrom, dateTo } = {}) {
  if (localArchiveReady()) return Object.fromEntries(
    (await sqliteSocialTypeCounts({ person,archived,dateFrom,dateTo })).map(row => [row.type, row.count]))
  const types = Object.keys(socialTypes)
  if (!supabase) {
    const counts = Object.fromEntries(types.map(type => [type, 0]))
    for (const row of demoRows()) {
      if (row.kind === 'social' && Boolean(row.is_archived) === archived && (!person || row.people.includes(person))
        && (!dateFrom || row.record_date >= dateFrom) && (!dateTo || row.record_date <= dateTo)) counts[row.type]++
    }
    return counts
  }
  return Object.fromEntries(await Promise.all(types.map(async type => {
    let query = supabase.from('social_record').select('id', { count:'exact', head:true }).eq('is_archived', archived).eq('type', type)
    if (person) query = query.contains('people', [person])
    if (dateFrom) query = query.gte('record_date', dateFrom)
    if (dateTo) query = query.lte('record_date', dateTo)
    const result = await query
    checkedResponse(result)
    return [type, result.count ?? 0]
  })))
}

export async function readSocialRecord(id) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null
  if (!supabase) return demoRows().find(row => row.kind === 'social' && row.id === id) ?? null
  const row = checkedResponse(await supabase.from('social_record').select(recordColumns.social_record).eq('id', id).maybeSingle())
  return row ? { ...row, kind: 'social' } : null
}

export async function socialPeople(search = '') {
  if (supabase) return checkedResponse(await supabase.rpc('social_people', { p_query: search.trim() }))
  const term = search.trim().toLowerCase()
  const dates = new Map()
  for (const row of demoRows().filter(row => row.kind === 'social')) {
    for (const name of row.people) {
      if (name.toLowerCase().includes(term) && row.record_date > (dates.get(name) ?? '')) dates.set(name, row.record_date)
    }
  }
  return [...dates.keys()].sort((a, b) => dates.get(b).localeCompare(dates.get(a)) || (a < b ? -1 : 1)).slice(0, 16)
}

export async function saveSocialRecord(input, create = false) {
  const { id } = input
  const clean = {...cleanSocialRecord(input),...categoryField(input)}
  if (typeof input.is_archived === 'boolean') clean.is_archived = input.is_archived
  if (supabase) {
    const table = supabase.from('social_record')
    let request = create ? table.insert({ id, ...clean }) : table.update(clean).eq('id', id)
    if (!create && input.expectedUpdatedAt) request = request.eq('updated_at', input.expectedUpdatedAt)
    const saved = checkedResponse(await request.select(recordColumns.social_record).maybeSingle())
    if (!saved) throw new Error('记录已在别处更新，请重新打开。')
    notifyChanged()
    return withPhotoCleanup({ ...saved, kind: 'social' }, () => flushPhotoCleanup(id))
  }

  for (const { path } of clean.images) {
    if (path && (!photoPathMatches(path, 'demo', id) || !await localRecordPhotoAvailable('social', path))) {
      throw new Error('照片尚未保存，请重新上传该照片。')
    }
  }
  const rows = demoRows()
  const previous = rows.find(row => row.kind === 'social' && row.id === id)

  if (!previous && !create) throw new Error('这条情谊记录已删除。')
  if (previous && create) throw new Error('这条情谊记录已存在。')
  const saved = normalizeDemoRow(defaultRow({ ...previous, ...clean,
    ...(input.local_details ? { local_details:input.local_details } : {}), id, kind: 'social', updated_at: new Date().toISOString() }))
  await storeDemo(previous ? rows.map(row => row === previous ? saved : row) : [...rows, saved], 'social', {id, expected:input.expectedUpdatedAt})
  if (!previous) return saved
  const retained = new Set(saved.images.map(photo => photo.path))
  const removed = previous.images.filter(photo => photo.path && !retained.has(photo.path))
  return withPhotoCleanup(saved, () => discardRecordPhotos('social', id, removed))
}

export async function setSocialArchived(id, archived, expectedUpdatedAt) {
  if (!supabase) return setArchived(id, archived, expectedUpdatedAt)
  let query = supabase.from('social_record').update({ is_archived: archived }).eq('id', id)
  if (expectedUpdatedAt) query = query.eq('updated_at',expectedUpdatedAt)
  if (!checkedResponse(await query.select('id').maybeSingle())) throw new Error('记录已在别处更新，请重新打开。')
  notifyChanged()
}

export async function deleteSocialRecord(id) {
  if (!supabase) return deleteEntry(id)
  checkedResponse(await supabase.from('social_record').delete().eq('id', id).select('id').single())
  notifyChanged()
  return withPhotoCleanup({}, () => flushPhotoCleanup(id))
}

export async function listTasks(group, date = localDate(), page = 1) {
  const currentPage = Math.max(1, Math.floor(Number(page)) || 1)
  if (supabase) return checkedResponse(await supabase.rpc('task_page', { p_group: group, p_date: date, p_page: currentPage }))
  if (localArchiveReady()) return sqliteTaskPage(group,date,currentPage)
  return localTaskPage(demoRows(), group, date, currentPage, RECORD_PAGE_SIZE)
}

export async function taskCalendarMarks(from, to) {
  if (supabase) return checkedResponse(await supabase.rpc('task_calendar_marks', { p_from: from, p_to: to }))
  if (localArchiveReady()) return sqliteTaskMarks(from,to)
  return localTaskMarks(demoRows(), from, to)
}

const taskFields = ['title', 'subject', 'plan_date', 'calendar_date', 'status', 'priority', 'note', 'is_archived', 'remind_time']

function reminderClockField(value) {
  if (value == null || value === '') return null
  const time = normalizeReminderClock(value)
  if (!time) throw new Error('请选择有效的提醒时间。')
  return time
}

export async function saveTask(input) {
  const { id } = input
  const clean = Object.fromEntries(taskFields.filter(key => input[key] !== undefined).map(key => [key, input[key]]))
  if (clean.title !== undefined) clean.title = clean.title.trim()
  if ((!id || 'title' in clean) && !clean.title) throw new Error('请填写任务名称。')
  if (!id && !('plan_date' in clean)) clean.plan_date = localDate()
  if (clean.plan_date === null) clean.calendar_date = null
  else if ('plan_date' in clean) {
    const calendar = dateFields(clean.plan_date, clean.calendar_date)
    if (!calendar) throw new Error('请选择计划日期。')
    clean.calendar_date = calendar
    clean.plan_date = calendar.solar_date
    const date = new Date(`${clean.plan_date}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean.plan_date) || !Number.isFinite(date.getTime())
      || date.toISOString().slice(0, 10) !== clean.plan_date) throw new Error('请选择计划日期。')
  }
  if ('priority' in clean && !Object.hasOwn(priorities, clean.priority)) throw new Error('请选择有效优先级。')
  if ('remind_time' in clean) clean.remind_time = reminderClockField(clean.remind_time)
  if ('status' in clean && !['pending', 'done', 'abandoned'].includes(clean.status)) throw new Error('任务状态无效。')
  if (supabase) {
    const table = supabase.from('tasks')
    let request = id ? table.update(clean).eq('id', id) : table.insert(clean)
    if (id && input.expectedUpdatedAt) request = request.eq('updated_at', input.expectedUpdatedAt)
    const row = checkedResponse(await request.select(recordColumns.tasks).maybeSingle())
    if (!row) throw new Error('记录已在别处更新，请重新打开。')
    notifyChanged('task')
    return { ...row, kind: 'task' }
  }
  const rows = demoRows()
  const previous = id ? rows.find(row => row.kind === 'task' && row.id === id) : null
  if (id && !previous) throw new Error('找不到该任务。')

  const now = new Date().toISOString()
  const completedAt = clean.status === 'done' ? previous?.completed_at ?? now : previous?.completed_at
  const task = normalizeTask({ id: id ?? crypto.randomUUID(), created_at: now, ...previous, ...clean, completed_at: completedAt, updated_at: now })
  if (previous) Object.assign(previous, task)
  else rows.push(task)
  await storeDemo(rows, 'task', {id,expected:input.expectedUpdatedAt})
  return task
}

export async function calendarTaskSummary(day) {
  if (supabase) return checkedResponse(await supabase.rpc('calendar_task_summary', { p_day: day }))
  if (localArchiveReady()) return sqliteTaskSummary(day)
  const rows = demoRows().filter(row => !row.is_archived)
  const tasks = rows.filter(row => row.kind === 'task' && row.plan_date === day)
  return { total: tasks.length, done: tasks.filter(task => task.is_completed).length,
    focus: rows.filter(row => row.kind === 'focus' && row.record_date === day).reduce((total,row) => total + row.duration_sec, 0) }
}

export async function calendarDayRecords(day, page = 1, kinds = null) {
  if (supabase && kinds) return checkedResponse(await supabase.rpc('calendar_day_record_page', { p_day: day, p_page: page, p_kinds: kinds }))
  if (supabase) return checkedResponse(await supabase.rpc('calendar_day_records', { p_day: day, p_page: page }))
  if (localArchiveReady()) return sqliteCalendarDay(day,page,true,kinds)
  const rows = demoRows().filter(row => !row.is_archived && row.record_date === day &&
    (kinds ?? ['checkin','book','exercise','movie','trip','social','essay']).includes(row.kind))
  rows.sort((a,b) => Number(a.kind !== 'checkin') - Number(b.kind !== 'checkin')
    || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
  return { rows: rows.slice((page-1)*RECORD_PAGE_SIZE,page*RECORD_PAGE_SIZE), total: rows.length }
}

export async function removeTask(id) {
  if (supabase) {
    checkedResponse(await supabase.from('tasks').delete().eq('id', id))
    notifyChanged('task')
    return
  }
  const rows = demoRows().filter(row => row.kind !== 'task' || row.id !== id)
  for (const row of rows) if (row.task_id === id) row.task_id = null
  await storeDemo(rows, 'task')
}

function cleanEntry(entry) {
  if (entry.kind === 'checkin' && entry.id) return { id: entry.id, notes: entry.notes ?? '' }
  const clean = Object.fromEntries(userFields.filter(field => entry[field] !== undefined).map(field => [field, entry[field]]))
  if (typeof clean.title === 'string') clean.title = clean.title.trim()
  if (!entry.id && !clean.record_date) clean.record_date = localDate()
  if (entry.kind === 'habit' && ('check_window_start' in entry || 'check_window_end' in entry)) {
    Object.assign(clean, normalizeHabitWindow(entry.check_window_start, entry.check_window_end))
  }
  if (entry.kind === 'habit' && Object.hasOwn(clean.payload ?? {},'remind_time')) {
    clean.payload = { ...clean.payload, remind_time:reminderClockField(clean.payload.remind_time) }
  }
  if (Object.hasOwn(photoBuckets, entry.kind) && Array.isArray(entry.images)) clean.images = normalizePhotoImages(entry.images)
  if (entry.kind === 'movie' && 'poster_url' in entry) clean.poster_url = photoHttpUrl(entry.poster_url) || null
  if (entry.kind === 'book' && 'cover_url' in entry) clean.cover_url = photoHttpUrl(entry.cover_url) || null
  if (entry.kind === 'focus' && 'task_id' in entry) clean.task_id = entry.task_id
  if (entry.kind === 'countdown') {
    if ('type' in entry) {
      if (!Object.hasOwn(importantDayTypes, entry.type)) throw new Error('请选择有效的日子类型。')
      clean.type = entry.type
    }
    if ('repeat_type' in entry || entry.mode === 'countup') {
      clean.repeat_type = entry.mode === 'countup' ? 'none' : entry.repeat_type
      if (!['none', 'yearly'].includes(clean.repeat_type)) throw new Error('请选择有效的重复方式。')
    }
  }
  return clean
}

function validateDemoRow(row, rows) {
  if (!kinds.has(row.kind) || typeof row.title !== 'string' || !row.title.trim() || !row.record_date) {
    throw new Error('请填写记录名称与日期')
  }
  const validSeconds = value => Number.isInteger(value) && value >= 0 && value <= 2_147_483_647
  if (![row.duration_sec, row.planned_sec].every(validSeconds)
    || !['countdown', 'countup'].includes(row.mode)
    || typeof row.is_completed !== 'boolean'
    || !['auto', 'manual', 'abandoned'].includes(row.end_reason)) {
    throw new Error('时长须为非负整数秒，计时字段须有效')
  }
  if (row.kind === 'checkin' && !rows.some(parent => parent.id === row.parent_id && parent.kind === 'habit')) {
    throw new Error('找不到打卡所关联的习惯')
  }
}

async function withPhotoCleanup(row, action) {
  try {
    await action()
    return row
  } catch {
    return { ...row, photoCleanupPending: true }
  }
}

export async function saveEntry(entry, { create = false, checkAt = null } = {}) {
  const clean = cleanEntry(entry)
  const completingFocus = clean.kind === 'focus' && clean.id && clean.title && Number.isInteger(clean.duration_sec)
  const checkinNote = entry.kind === 'checkin' && Boolean(entry.id)
  if (!supabase) {
    for (const { path } of clean.images ?? []) {
      if (path && (!photoPathMatches(path, 'demo', clean.id) || !await localRecordPhotoAvailable(clean.kind, path))) {
        throw new Error('照片尚未保存，请重新上传该照片。')
      }
    }
    const rows = demoRows()
    if (clean.task_id && !rows.some(row => row.kind === 'task' && row.id === clean.task_id)) clean.task_id = null
    if (clean.kind === 'checkin' && !clean.id) {
      const parent = rows.find(row => row.id === clean.parent_id && row.kind === 'habit' && !row.is_archived)
      if (!parent) throw new Error('找不到可打卡的习惯。')
      const now = new Date()
      if (clean.record_date < parent.record_date || clean.record_date > localDate(now)) throw new Error('此日期不可打卡。')
      if (checkAt && (!Number.isFinite(+checkAt) || +checkAt > +now || localDate(checkAt) !== clean.record_date)) {
        throw new Error('打卡时间须在所选日期，且不能晚于当前时间。')
      }
      const existing = rows.find(row => row.kind === 'checkin' && row.parent_id === clean.parent_id && row.record_date === clean.record_date)
      if (existing?.is_archived) throw new Error('这一天已有归档打卡记录。')
      if (existing) return existing
      clean.title = parent.title
      Object.assign(clean, classifyDemoHabitCheckin(parent, clean.record_date, checkAt ?? now),
        { created_at: now.toISOString(), updated_at: now.toISOString() })
    }
    const index = clean.id ? rows.findIndex(row => row.id === clean.id) : -1
    if (create && index >= 0) throw new Error('这条记录已存在，请重新打开后编辑。')
    if (checkinNote && (index < 0 || rows[index].kind !== 'checkin')) throw new Error('找不到这条打卡记录。')
    if (completingFocus && index >= 0) return rows[index]
    const previous = rows[index]

    if (clean.images && clean.images.length > Math.max(photoLimits[clean.kind], recordPhotoImages(previous).length)) {
      throw new Error('照片数量超过上限。')
    }
    const row = index < 0
      ? normalizeDemoRow(defaultRow(clean))
      : { ...rows[index], ...clean, updated_at: new Date().toISOString() }
    validateDemoRow(row, rows)
    if (index < 0) rows.push(row)
    else rows[index] = row
    if (previous?.task_id && previous.task_id !== row.task_id) refreshLinkedStudy(rows, previous.task_id)
    if (row.task_id) refreshLinkedStudy(rows, row.task_id)
    await storeDemo(rows,clean.kind,{id:clean.id,expected:entry.expectedUpdatedAt})
    if (previous && clean.images) {
      const retained = new Set(clean.images.map(photo => photo.path))
      const removed = recordPhotoImages(previous).filter(photo => photo.path && !retained.has(photo.path))
      return withPhotoCleanup(row, () => discardRecordPhotos(row.kind, row.id, removed))
    }
    return row
  }

  const table = supabase.from('entries')
  const columns = entry.kind === 'countdown' ? [...entryFields, 'type', 'repeat_type'].join(',') : entryFields.join(',')
  let saved
  if (clean.kind === 'checkin' && !clean.id) {
    const args = { p_habit_id: clean.parent_id, p_record_date: clean.record_date }
    saved = checkedResponse(await supabase.rpc(checkAt ? 'habit_checkin_v4' : 'habit_checkin_v3',
      checkAt ? { ...args, p_checked_at: checkAt.toISOString() } : args))
  } else if (completingFocus) {
    const result = await table.upsert(clean, {
      onConflict: 'user_id,id', ignoreDuplicates: true, defaultToNull: false,
    }).select(columns)
    saved = checkedResponse(result)[0]
    if (!saved) saved = checkedResponse(await table.select(columns).eq('id', clean.id).single())
  } else if (create && clean.id && Object.hasOwn(photoBuckets, clean.kind)) {
    saved = checkedResponse(await table.upsert(clean, { onConflict: 'user_id,id', defaultToNull: false }).select(columns).single())
  } else if (clean.id && !create) {
    const id = clean.id
    delete clean.id
    let query = table.update(clean).eq('id', id)
    if (checkinNote) query = query.eq('kind', 'checkin')
    if (entry.kind === 'countdown') query = query.eq('kind', 'countdown')
    if (entry.expectedUpdatedAt) query = query.eq('updated_at', entry.expectedUpdatedAt)
    saved = checkedResponse(await query.select(columns).maybeSingle())
    if (!saved) throw new Error('记录已在别处更新，请重新打开。')
  } else {
    saved = checkedResponse(await table.insert(clean).select(columns).single())
  }
  notifyChanged()
  if (saved?.id && clean.images) return withPhotoCleanup(saved, () => flushPhotoCleanup(saved.id))
  return saved
}

export async function deleteEntry(id) {
  if (!supabase) {
    const rows = demoRows()
    const record = rows.find(entry => entry.id === id)
    const remaining = rows.filter(entry => entry.id !== id && entry.parent_id !== id)
    if (record?.task_id) refreshLinkedStudy(remaining, record.task_id)
    await storeDemo(remaining)
    if (record && Object.hasOwn(photoBuckets, record.kind)) {
      return withPhotoCleanup({}, () => discardRecordPhotos(record.kind, id, recordPhotoImages(record)))
    }
    return undefined
  }
  const deleted = checkedResponse(await supabase.from('entries').delete().eq('id', id).select('kind'))
  notifyChanged()
  if (deleted.some(record => Object.hasOwn(photoBuckets, record.kind))) {
    return withPhotoCleanup({}, () => flushPhotoCleanup(id))
  }
  return undefined
}

export async function countHabitCheckins(id) {
  if (supabase) return checkedResponse(await supabase.rpc('habit_checkin_count', { p_habit_id: id }))
  const rows = demoRows()
  if (!rows.some(row => row.id === id && row.kind === 'habit')) throw new Error('找不到该习惯。')
  return rows.filter(row => row.kind === 'checkin' && row.parent_id === id).length
}

export async function deleteHabitCheckin(id) {
  const missing = '找不到该打卡记录。'
  if (!supabase) {
    const rows = demoRows()
    if (!rows.some(row => row.id === id && row.kind === 'checkin')) throw new Error(missing)
    await storeDemo(rows.filter(row => row.id !== id))
    return
  }
  const deleted = checkedResponse(await supabase.from('entries').delete()
    .eq('id', id).eq('kind', 'checkin').select('id').maybeSingle())
  if (!deleted) throw new Error(missing)
  notifyChanged()
}

export async function deleteHabit(id, expectedCount) {
  const countChanged = '打卡记录数已变化，请重新打开删除确认。'
  if (!Number.isInteger(expectedCount) || expectedCount < 0) throw new Error('请先确认要删除的打卡记录数。')
  if (!supabase) {
    const rows = demoRows()
    if (!rows.some(row => row.id === id && row.kind === 'habit')) throw new Error('找不到该习惯。')
    if (rows.filter(row => row.kind === 'checkin' && row.parent_id === id).length !== expectedCount) throw new Error(countChanged)
    await storeDemo(rows.filter(row => row.id !== id && row.parent_id !== id))
    return
  }
  const result = await supabase.rpc('delete_habit', { p_habit_id: id, p_expected_count: expectedCount })
  if (result.error?.code === '40001') throw new Error(countChanged)
  checkedResponse(result)
  notifyChanged()
}

export async function setArchived(id, archived, expectedUpdatedAt) {
  const archived_at = archived ? new Date().toISOString() : null
  if (!supabase) {
    const rows = demoRows()
    const row = rows.find(entry => entry.id === id)

    if (row) Object.assign(row, { is_archived: archived, archived_at, updated_at: new Date().toISOString() })
    await storeDemo(rows,undefined,{id,expected:expectedUpdatedAt})
    return
  }
  let query = supabase.from('entries').update({ is_archived: archived }).eq('id', id)
  if (expectedUpdatedAt) query = query.eq('updated_at',expectedUpdatedAt)
  if (!checkedResponse(await query.select('id').maybeSingle())) throw new Error('记录已在别处更新，请重新打开。')
  notifyChanged()
}

export async function archiveOlderEntries(before) {
  if (supabase) {
    const count = checkedResponse(await supabase.rpc('archive_older_entries', { p_before: before }))
    notifyChanged()
    return count
  }
  const rows = demoRows()
  const now = new Date().toISOString()
  let changed = 0
  for (const row of rows) {
    const eligible = ['focus', 'exercise', 'movie', 'trip'].includes(row.kind)
      || (row.kind === 'task' && row.status === 'done' && row.plan_date < before)
      || (row.kind === 'book' && row.status === 'finished')
    if (eligible && !row.is_archived && (row.record_date ?? row.plan_date) < before) {
      Object.assign(row, { is_archived: true, archived_at: now, updated_at: now })
      changed += 1
    }
  }
  await storeDemo(rows)
  return changed
}

export async function focusStatistics() {
  if (supabase) return checkedResponse(await supabase.rpc('focus_stats_v2'))
  if (localArchiveReady()) return sqliteFocusStatistics()
  return demoFocusStats(demoRows())
}

export async function dashboardSummary(page = 1) {
  if (supabase) return checkedResponse(await supabase.rpc('dashboard_stats_v3', { p_page: page }))
  if (localArchiveReady()) return sqliteDashboardSummary(page)
  return demoDashboardStats(demoRows(), page, RECORD_PAGE_SIZE, localDiaryActivity(localDate()))
}

export async function dashboardActivity(page) {
  const number = Math.max(1, Math.trunc(Number(page)) || 1)
  if (supabase) return checkedResponse(await supabase.rpc('dashboard_activity_page', { p_page: number }))
  if (localArchiveReady()) return sqliteDashboardActivity(number)
  return demoDashboardActivity(demoRows(), localDiaryActivity(localDate())).slice((number - 1) * RECORD_PAGE_SIZE, number * RECORD_PAGE_SIZE)
}

export async function readDashboardTask(id) {
  if (supabase) return checkedResponse(await supabase.from('tasks').select(recordColumns.tasks).eq('id', id).maybeSingle())
  return readEntry(id, 'task')
}

export async function bookStatistics() {
  if (supabase) return checkedResponse(await supabase.rpc('book_stats_v2'))
  if (localArchiveReady()) return sqliteBookStatistics()
  return { finishedCount: demoRows().filter(row => row.kind === 'book' && !row.is_archived && row.status === 'finished').length }
}

export async function exerciseStatistics(month) {
  if (supabase) return checkedResponse(await supabase.rpc('exercise_stats_v2', { p_month: month }))
  if (localArchiveReady()) return sqliteExerciseStatistics(month)
  return demoExerciseStats(demoRows(), month)
}

export async function recordModuleOverview(kind, filters, monthly, archived) {
  const {dateFrom,dateTo,status=null,categoryId=null} = filters
  if (supabase) return checkedResponse(await supabase.rpc('wanxiang_filtered_overview',{
    p_kind:kind,p_from:dateFrom,p_to:dateTo,p_monthly:monthly,p_archived:archived,p_status:status,p_category_id:categoryId,
  }))
  if (localArchiveReady()) return sqliteRecordModuleOverview(kind,filters,monthly,archived)
  const summary={ counts:{},count:0,durationSec:0,distance:0,calories:0,buckets:[] }
  const buckets=new Map()
  for (const row of demoRows().filter(row=>row.kind===kind && row.is_archived===archived &&
    matchesCategory(kind,row,categoryId) && (!status||recordStatus(kind,row.status)===status) &&
    (!dateFrom||row.record_date>=dateFrom)&&(!dateTo||row.record_date<=dateTo))) {
    const state=recordStatus(kind,row.status)
    if (state) summary.counts[state]=(summary.counts[state]??0)+1
    summary.count++
    if(kind!=='exercise') continue
    summary.durationSec+=row.duration_sec
    summary.distance+=Number(row.payload?.distance)||0
    summary.calories+=Number(row.payload?.calories)||0
    const label=monthly?row.record_date.slice(0,7):row.record_date
    buckets.set(label,(buckets.get(label)??0)+row.duration_sec)
  }
  summary.buckets=[...buckets.entries()].sort().map(([label,seconds])=>({label,seconds}))
  return summary
}

export async function habitStatistics(month, selected, habitIds) {
  if (!habitIds.length) return {}
  if (supabase) return checkedResponse(await supabase.rpc('habit_stats_v3', { p_month: month, p_selected: selected, p_habit_ids: habitIds }))
  if (localArchiveReady()) return sqliteHabitStats(month,selected,habitIds)
  return demoHabitStats(demoRows(), month, selected, habitIds)
}

export async function calendarStatistics(from, to) {
  if (supabase) return checkedResponse(await supabase.rpc('calendar_stats_v3', { p_from: from, p_to: to }))
  if (localArchiveReady()) return sqliteCalendarStatistics(from,to)
  return demoCalendarStats(demoRows(), from, to)
}

export async function calendarDay(date, page = 1) {
  const currentPage = Math.max(1, Math.floor(Number(page)) || 1)
  if (supabase) return checkedResponse(await supabase.rpc('calendar_day_v3', { p_day: date, p_page: currentPage }))
  if (localArchiveReady()) return sqliteCalendarDay(date,currentPage)
  const rows = demoCalendarRows(demoRows(), date, date)
  return { rows: rows.slice((currentPage - 1) * RECORD_PAGE_SIZE, currentPage * RECORD_PAGE_SIZE), total: rows.length }
}

export async function exportBackup() {
  if (supabase) return checkedResponse(await supabase.rpc('export_records_backup_v3'))
  const rows = demoRows()
  return exportLocalPhotoFiles(createBackup(rows), rows)
}

export async function importBackup(backup) {
  const incoming = parseBackup(backup)
  if (supabase) {
    const { photoFiles, ...metadata } = backup
    const count = checkedResponse(await supabase.rpc('import_records_backup', { p_backup: metadata }))
    notifyChanged()
    await flushPhotoCleanup().catch(() => {})
    return count
  }
  const current = demoRows()
  const { rows, changed } = mergeBackup(current, incoming)
  const ids = new Set(rows.filter(row => row.kind === 'task').map(row => row.id))
  for (const row of rows) if (row.task_id && !ids.has(row.task_id)) row.task_id = null
  for (const id of ids) refreshLinkedStudy(rows, id)
  await restoreLocalPhotoFiles(rows, current, backup.photoFiles, storeDemo)
  return changed
}
