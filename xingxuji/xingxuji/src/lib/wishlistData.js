import {categoryField} from './categories.js'
import { recordColumns } from '../repository/cloud/columns.js'
import { readArchive, writeArchive } from './archiveStorage.js'
import { localArchiveReady } from '../repository/local/index.ts'
import { sqliteWishOverview } from '../repository/local/statistics.ts'
import { supabase } from './supabase.js'
import { localDate } from './dates.js'
import { invalidateReviews } from './reviewCache.js'
import { photoPathMatches } from './photoRecords.js'
import { discardRecordPhotos, flushPhotoCleanup, localRecordPhotoAvailable } from './photos.js'
import { WISH_PAGE_SIZE, canDrawWish, cleanWish, cleanWishLog, coverImages, localWishOverview, newestFirst } from './wishlist.js'

export const wishlistStorageKey = 'xingxuji:wishlist-v1'
const localRead = () => JSON.parse(readArchive(wishlistStorageKey) ?? '{"wishes":[],"logs":[]}')
async function localSave(value,version) {
  await writeArchive(wishlistStorageKey, JSON.stringify(value),version)
  invalidateReviews()
}
function checkedWrite(response) {
  const data = checked(response)
  invalidateReviews()
  return data
}
function checked({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

async function verifyLocalPhotos(kind, id, images) {
  for (const { path } of images) {
    if (path && (!photoPathMatches(path, 'demo', id) || !await localRecordPhotoAvailable(kind, path))) throw new Error('请重新上传无法读取的照片。')
  }
}

async function discardRemoved(kind, id, previous, saved = []) {
  const retained = new Set(saved.map(photo => photo.path))
  await discardRecordPhotos(kind, id, previous.filter(photo => photo.path && !retained.has(photo.path)))
}

export async function fetchWishlist({ today = localDate(), category = '', pages = {},categoryId=null,dateFrom=null,dateTo=null,archived=null,status=null } = {}) {
  if (supabase) return checked(await supabase.rpc('wishlist_overview_filtered', {p_category_id:categoryId,p_from:dateFrom,p_to:dateTo,p_archived:archived,p_status:status, p_today: today, p_category: category || null, p_pages: pages }))
  if (localArchiveReady()) return sqliteWishOverview(today,category,pages,{categoryId,dateFrom,dateTo,archived,status})
  const { wishes, logs } = localRead()
  return localWishOverview(wishes, logs, today, category, pages,{categoryId,dateFrom,dateTo,archived,status})
}

export async function fetchWish(id) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null
  if (supabase) return checked(await supabase.from('wishlist').select(recordColumns.wishlist).eq('id', id).maybeSingle())
  return localRead().wishes.find(wish => wish.id === id) ?? null
}

export async function fetchWishLogs(wishId, page = 1) {
  const start = (page - 1) * WISH_PAGE_SIZE
  if (supabase) {
    const response = await supabase.from('wishlist_logs').select(recordColumns.wishlist_logs, { count: 'exact' }).eq('wish_id', wishId)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(start, start + WISH_PAGE_SIZE - 1)
    return { rows: checked(response), total: response.count }
  }
  const logs = localRead().logs.filter(log => log.wish_id === wishId).sort(newestFirst)
  return { rows: logs.slice(start, start + WISH_PAGE_SIZE), total: logs.length }
}

export async function saveWish(id, draft, photos, create) {
  const fields = {...cleanWish(draft, photos),...categoryField(draft)}
  if (supabase) {
    const table = supabase.from('wishlist')
    let result = create ? table.upsert({ id, ...fields }) : table.update(fields).eq('id', id)
    if (!create && draft.expectedUpdatedAt) result = result.eq('updated_at', draft.expectedUpdatedAt)
    const saved = checkedWrite(await result.select(recordColumns.wishlist).maybeSingle())
    if (!saved) throw new Error('记录已在别处更新，请重新打开。')
    await flushPhotoCleanup(id).catch(() => {})
    return saved
  }
  await verifyLocalPhotos('wish-cover', id, coverImages(fields))
  const data = localRead()
  const previous = data.wishes.find(wish => wish.id === id)
  if (!previous && !create) throw new Error('找不到这条愿望。')

  const saved = { id, status: 'pending', fulfilled_at: null, fulfilled_note: '', is_archived: false,
    created_at: new Date().toISOString(), ...previous, ...fields,
    ...(draft.local_details ? { local_details:draft.local_details } : {}), updated_at: new Date().toISOString() }
  data.wishes = previous ? data.wishes.map(wish => wish.id === id ? saved : wish) : [...data.wishes, saved]
  await localSave(data,{id,expected:draft.expectedUpdatedAt})
  await discardRemoved('wish-cover', id, coverImages(previous), coverImages(saved)).catch(() => {})
  return saved
}

export async function saveWishLog({ id, wishId, content, photos, mode, expectedUpdatedAt }) {
  const fields = cleanWishLog(content, photos, mode !== 'progress')
  if (supabase) {
    let saved
    if (mode === 'fulfill') {
      saved = checkedWrite(await supabase.rpc('fulfill_wish', { p_wish_id: wishId, p_log_id: id,
        p_content: fields.content, p_image_urls: fields.image_urls }))
    } else {
      const table = supabase.from('wishlist_logs')
      let result = mode === 'edit' ? table.update(fields).eq('id', id).eq('wish_id', wishId)
        : table.upsert({ id, wish_id: wishId, ...fields })
      if (mode === 'edit' && expectedUpdatedAt) result = result.eq('updated_at', expectedUpdatedAt)
      saved = checked(await result.select(recordColumns.wishlist_logs).maybeSingle())
      if (!saved) throw new Error('记录已在别处更新，请重新打开。')
    }
    await flushPhotoCleanup(id).catch(() => {})
    return saved
  }
  await verifyLocalPhotos('wish-log', id, fields.image_urls)
  const data = localRead()
  const wish = data.wishes.find(row => row.id === wishId)
  if (!wish) throw new Error('找不到这条愿望。')
  const previous = data.logs.find(row => row.id === id && row.wish_id === wishId)
  const now = new Date().toISOString()
  if (mode === 'edit' && !previous) throw new Error('找不到这条记录。')

  if (mode === 'edit' && previous.kind === 'progress') cleanWishLog(content, photos, false)
  if (mode === 'fulfill' && previous?.kind === 'fulfilled') return previous
  if (mode === 'fulfill' && (wish.is_archived || wish.status !== 'pending')) throw new Error('这条愿望当前无法标记为实现。')
  const saved = { id, wish_id: wishId, created_at: now, kind: mode === 'fulfill' ? 'fulfilled' : 'progress', ...previous, ...fields, updated_at: now }
  if (mode === 'fulfill') Object.assign(wish, { status: 'fulfilled', fulfilled_at: saved.created_at })
  if (saved.kind === 'fulfilled') wish.fulfilled_note = saved.content
  data.logs = previous ? data.logs.map(log => log.id === id ? saved : log) : [...data.logs, saved]
  await localSave(data,{id,expected:expectedUpdatedAt})
  await discardRemoved('wish-log', id, previous?.image_urls ?? [], saved.image_urls).catch(() => {})
  return saved
}

export async function deleteWishLog(wishId, logId) {
  if (supabase) {
    checked(await supabase.from('wishlist_logs').delete().eq('wish_id', wishId).eq('id', logId).select('id').single())
    await flushPhotoCleanup(logId).catch(() => {})
    return
  }
  const data = localRead()
  const log = data.logs.find(row => row.id === logId && row.wish_id === wishId)
  if (!log) throw new Error('找不到这条记录。')
  if (log.kind === 'fulfilled') {
    const wish = data.wishes.find(row => row.id === wishId)
    if (wish) wish.fulfilled_note = ''
  }
  data.logs = data.logs.filter(row => row !== log)
  await localSave(data)
  await discardRemoved('wish-log', logId, log.image_urls).catch(() => {})
}

export async function deleteWish(id) {
  if (supabase) {
    checkedWrite(await supabase.from('wishlist').delete().eq('id', id).select('id').single())
    await flushPhotoCleanup().catch(() => {})
    return
  }
  const data = localRead()
  const wish = data.wishes.find(row => row.id === id)
  if (!wish) throw new Error('找不到这条愿望。')
  const logs = data.logs.filter(log => log.wish_id === id)
  data.wishes = data.wishes.filter(row => row !== wish)
  data.logs = data.logs.filter(log => log.wish_id !== id)
  await localSave(data)
  await Promise.allSettled([discardRemoved('wish-cover', id, coverImages(wish)),
    ...logs.map(log => discardRemoved('wish-log', log.id, log.image_urls))])
}

export async function setWishArchived(wish, archived) {
  const fields = { is_archived: archived }
  if (!archived && wish.status === 'abandoned') fields.status = 'pending'
  if (supabase) return checkedWrite(await supabase.from('wishlist').update(fields).eq('id', wish.id)
    .eq('status', wish.status).eq('is_archived', wish.is_archived).select('id').single())
  const data = localRead()
  const row = data.wishes.find(item => item.id === wish.id)
  if (!row) throw new Error('找不到这条愿望。')
  Object.assign(row, fields)
  await localSave(data)
}

export async function drawWish(previous) {
  if (supabase) return checked(await supabase.rpc('draw_wish', { p_previous: previous || null }))
  const candidates = localRead().wishes.filter(wish => canDrawWish(wish) && wish.id !== previous)
  return candidates[Math.floor(Math.random() * candidates.length)] ?? null
}

export async function abandonWish(id) {
  if (supabase) return checkedWrite(await supabase.from('wishlist').update({ status: 'abandoned', is_archived: true })
    .eq('id', id).eq('status', 'pending').eq('time_type', 'someday').eq('is_archived', false).select('id').single())
  const data = localRead()
  const row = data.wishes.find(wish => wish.id === id && canDrawWish(wish))
  if (!row) throw new Error('这条愿望已更新。')
  Object.assign(row, { status: 'abandoned', is_archived: true })
  await localSave(data)
}
