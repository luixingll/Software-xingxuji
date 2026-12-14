import { readArchive, writeArchive } from './archiveStorage.js'
import { supabase, user } from './supabase.js'
import { localDate } from './dates.js'
import { dateFields } from '../utils/chinadate.js'
import { invalidateReviews } from './reviewCache.js'
import { cleanDiary, diaryDraft, localDiaryOverview } from './diary.js'
import { discardRecordPhotos, flushPhotoCleanup, localRecordPhotoAvailable } from './photos.js'
import { photoPathMatches } from './photoRecords.js'
import { activeArchiveId, localArchiveReady, readLocalDiary, changeLocalDiary, localRepository } from '../repository/local/index.ts'
import { sqliteDiaryOverview } from '../repository/local/statistics.ts'

export const diaryStorageKey = 'xingxuji:diary-v1'
const localRows = () => JSON.parse(readArchive(diaryStorageKey) ?? '[]')
export const diaryFields = 'id,category_id,entry_date,title,content,mood,weather,images,tags,is_private,is_archived,word_count,calendar_date,created_at,updated_at'
async function store(rows) {
  await writeArchive(diaryStorageKey, JSON.stringify(rows))
  invalidateReviews()
}
const draftKey = (day, owner = user.value?.id ?? 'demo') => `xingxuji:diary-draft:${owner === 'demo' && activeArchiveId.value ? activeArchiveId.value : owner}:${day}`

export function readDiaryDraft(day, owner) {
  try { return JSON.parse(localStorage.getItem(draftKey(day, owner)) ?? 'null') }
  catch { return null }
}

export function storeDiaryDraft(day, draft, owner) {
  localStorage.setItem(draftKey(day, owner), JSON.stringify(draft))
}

export function clearDiaryDraft(day, editorToken, owner) {
  if (!editorToken || readDiaryDraft(day, owner)?.token === editorToken) localStorage.removeItem(draftKey(day, owner))
}

function checked({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

export async function fetchDiaryOverview({ today = localDate(), month = `${today.slice(0, 7)}-01`, term = '', filter = 'all', page = 1, archivePage = null,categoryId=null,dateFrom=null,dateTo=null } = {}) {
  term = term.trim().slice(0, 100)
  if (supabase) return checked(await supabase.rpc('diary_overview_filtered', { p_category_id:categoryId,p_from:dateFrom,p_to:dateTo,
    p_today: today, p_month: month, p_query: term, p_filter: filter, p_page: page, p_archive_page: archivePage,
  }))
  if (localArchiveReady()) return sqliteDiaryOverview({ today,month,term,filter,page,archivePage,categoryId,dateFrom,dateTo })
  return localDiaryOverview(localRows(), { today, month, term, filter, page, archivePage,categoryId,dateFrom,dateTo })
}

export async function fetchDiaryDay(day) {
  if (supabase) return checked(await supabase.from('diary_entry').select(diaryFields).eq('entry_date', day).maybeSingle())
  if (localArchiveReady()) return readLocalDiary(day)
  return localRows().find(row => row.entry_date === day) ?? null
}

export function localDiaryActivity(today) {
  return localRows().filter(row => row.entry_date === today && !row.is_archived && !row.is_private).map(row =>
    ({ id: row.id, kind: 'diary', title: '写了一篇日记', created_at: row.created_at, created_record_date: today }))
}

export class DiaryConflictError extends Error {
  constructor() { super('这一天的日记已在别处更新。本机草稿会保留。') }
}

async function discardRemovedPhotos(id, previous, retained = []) {
  const keep = new Set(retained.map(photo => photo.path))
  await discardRecordPhotos('diary', id, previous.filter(photo => photo.path && !keep.has(photo.path)))
}

export async function discardDiaryDraft(day, entry) {
  const draft = readDiaryDraft(day)
  clearDiaryDraft(day)
  if (!draft) return
  await discardRemovedPhotos(draft.id, diaryDraft(draft.fields).images, entry?.images).catch(() => {})
}

export async function saveDiaryDay({ id, day, updatedAt, draft, createOnly = false }) {
  const existingDay = () => new Error('这一天已有日记，请选择其他日期，或打开现有日记手动补录。')
  const fields = cleanDiary(draft)
  fields.calendar_date = dateFields(day, fields.calendar_date)
  if (supabase) {
    const table = supabase.from('diary_entry')
    const request = updatedAt && !createOnly
      ? table.update(fields).eq('id', id).eq('entry_date', day).eq('updated_at', updatedAt)
      : table.insert({ id, entry_date: day, ...fields })
    const result = await request.select(diaryFields).maybeSingle()
    if (result.error?.code === '23505' || !result.error && !result.data) throw createOnly ? existingDay() : new DiaryConflictError()
    const saved = checked(result)
    invalidateReviews()
    void flushPhotoCleanup(id).catch(() => {})
    return saved
  }
  const profile = activeArchiveId.value
  for (const { path } of fields.images) {
    if (!photoPathMatches(path, 'demo', id) || !await localRecordPhotoAvailable('diary', path)) throw new Error('请重新上传无法读取的照片。')
  }
  if (profile) {
    const {previous,saved} = await changeLocalDiary(profile,day,current => {
      if (createOnly && current) throw existingDay()
      return {id,is_archived:false,...current,...fields}
    },updatedAt)
    if (previous) await discardRemovedPhotos(saved.id,previous.images,saved.images).catch(() => {})
    return saved
  }
  const rows = localRows()
  const previous = rows.find(row => row.entry_date === day)
  if (createOnly && previous) throw existingDay()
  const now = new Date(Math.max(Date.now(), (Date.parse(previous?.updated_at) || 0) + 1)).toISOString()
  const saved = { id, entry_date: day, created_at: now, is_archived: false, ...previous, ...fields, updated_at: now }
  await store(previous ? rows.map(row => row === previous ? saved : row) : [...rows, saved])
  if (previous) await discardRemovedPhotos(id, previous.images, saved.images).catch(() => {})
  return saved
}

export async function setDiaryArchived(row, archived) {
  if (supabase) {
    let query = supabase.from('diary_entry').update({ is_archived: archived }).eq('id', row.id).eq('is_archived', !archived)
    if (row.updated_at) query = query.eq('updated_at', row.updated_at)
    const saved = checked(await query.select('id').maybeSingle())
    if (!saved) throw new Error('记录已在别处更新，请重新打开。')
    invalidateReviews()
    return saved
  }
  if (localArchiveReady()) {
    const {saved} = await changeLocalDiary(activeArchiveId.value,row.entry_date,previous => {
      if (!previous || previous.id !== row.id) throw new Error('找不到这篇日记。')
      return { ...previous,is_archived:archived }
    },row.updated_at)
    return saved
  }
  const rows = localRows()
  const previous = rows.find(item => item.id === row.id)
  if (!previous) throw new Error('找不到这篇日记。')
  previous.is_archived = archived
  previous.updated_at = new Date(Math.max(Date.now(), Date.parse(previous.updated_at) + 1)).toISOString()
  await store(rows)
  return previous
}

export async function deleteDiary(row) {
  if (supabase) {
    checked(await supabase.from('diary_entry').delete().eq('id', row.id).select('id').single())
    invalidateReviews()
    await discardDiaryDraft(row.entry_date)
    void flushPhotoCleanup(row.id).catch(() => {})
    return
  }
  if (localArchiveReady()) {
    await localRepository.removeRecord(row.id)
    await discardDiaryDraft(row.entry_date)
    return
  }
  const rows = localRows()
  const previous = rows.find(item => item.id === row.id)
  if (!previous) throw new Error('找不到这篇日记。')
  await store(rows.filter(item => item !== previous))
  await discardDiaryDraft(row.entry_date)
  await discardRemovedPhotos(row.id, previous.images).catch(() => {})
}
