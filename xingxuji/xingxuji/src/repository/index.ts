import { notifyChanged } from '../lib/recordChanges.js'
import { localDate } from '../lib/dates.js'
import { appStore } from '../stores/appStore.js'
import { cloudRepository } from './cloud/index'
import { activeArchiveId, cleanupTrash, localRepository, startLocalTabUpdates } from './local/index'
import { photoUrl, reconcilePhotoTrash } from './local/photoFiles'
import { queueSync, startSync, syncNow, syncStatus } from './local/sync'
import { enqueueWebDav, startWebDav } from './local/webdav'
import { uploadRecordPhoto, discardRecordPhotos, resolvePhotoImages } from '../lib/photos.js'
import { supabase, user as currentUser } from '../lib/supabase.js'
import * as entries from '../lib/data.js'
import * as diaries from '../lib/diaryData.js'
import * as wishes from '../lib/wishlistData.js'
import { cachedPage, invalidatePages } from '../lib/pageCache.js'
import { loadProfile, accountProfile, patchProfile } from '../lib/profileData.js'

export const repository = appStore.localArchive ? localRepository : cloudRepository
export const { listRecords, getRecord, addRecord, updateRecord, removeRecord, restoreRecord } = repository
export const listDiaries = options => listRecords('diary_entry', options)
export const listHabits = options => listRecords('habit', options)
export const listCheckins = options => listRecords('habit_checkins', options)
export const listWishes = options => listRecords('wishlist', options)
export const savePhoto = (file, refId, kind, progress) => uploadRecordPhoto(kind, refId, file, progress)
export async function getPhotoUrl(refId, kind, original = false) {
  if (appStore.localArchive) return photoUrl(kind, refId, original)
  return (await resolvePhotoImages(kind, [{ path: refId }]))[0]?.url ?? ''
}
export const deletePhoto = (refId, kind, path) => discardRecordPhotos(kind, refId, [{ path }])
export { activeArchiveId, syncNow, syncStatus }
export const listBackups = async () => (await import('./local/backups')).listBackups()
export const findBackup = async id => (await import('./local/backups')).findBackup(id)
export const restoreBackup = async (id, options) => (await import('./local/backups')).restoreBackup(id, options)
export async function getProfile() { await loadProfile(); return accountProfile.value }
export const saveProfile = patchProfile
export { authenticate, cloudAuthAvailable, createRecoveryClient, demoMode, requestPasswordCode,
  signOut, updateAccount, user, cloudUser, initializeAuth, disposeAuth, authExpired } from '../lib/supabase.js'
export const accountIsCloud = Boolean(supabase)
const read = (module, key, fn) => (...args) => {
  const scope = activeArchiveId.value || currentUser.value?.id
  return scope ? cachedPage(scope, [module,key,localDate(),args], () => fn(...args)) : fn(...args)
}
const write = (modules, fn) => async (...args) => {
  invalidatePages('stats',...modules)
  try { return await fn(...args) }
  finally { invalidatePages('stats',...modules) }
}
const dashboardQuery = read('home','summary',async page => ({ ...await entries.dashboardSummary(page), fetchedAt: Date.now() }))
const studyQuery = read('study','stats',entries.focusStatistics)
const rangeQuery = read('stats','range',range => repository.statSummary(range))

export function statSummary(range: { from?: string, to?: string, view?: 'dashboard'|'study', page?: number } = {}) {
  if (range.view === 'dashboard') return dashboardQuery(range.page)
  if (range.view === 'study') return studyQuery()
  return rangeQuery({ from:range.from, to:range.to })
}

export const dashboardSummary = (page = 1) => statSummary({ view:'dashboard', page })
export const focusStatistics = () => statSummary({ view:'study' })
export async function deleteArchivedFocus(id: string) {
  if (appStore.localArchive) return (await import('./local/index')).removeArchivedFocus(id)
  if (!supabase) throw new Error('请重新登录后重试。')
  const { data, error } = await supabase.from('entries').delete().eq('user_id', currentUser.value.id)
    .eq('kind', 'focus').eq('is_archived', true).eq('id', id).select('id').maybeSingle()
  if (error || !data) throw new Error('删除失败，请刷新专注记录后重试。')
  notifyChanged('focus')
}
export const listFocusGroups = read('study','groups',entries.listFocusGroups)
export const listEntries = read('records','entries',entries.listEntries)
export const bookStatistics = read('records','books',entries.bookStatistics)
export const exerciseStatistics = read('records','exercise',entries.exerciseStatistics)
export const listTasks = read('calendar','tasks',entries.listTasks)
export const taskCalendarMarks = read('calendar','task-marks',entries.taskCalendarMarks)
export const calendarDayRecords = read('calendar','activity',entries.calendarDayRecords)
export const calendarTaskSummary = read('calendar','totals',entries.calendarTaskSummary)
export const calendarStatistics = read('calendar','day-stats',entries.calendarStatistics)
export const habitStatistics = read('calendar','habit-stats',entries.habitStatistics)
export const listImportantDays = read('calendar','important-days',entries.listImportantDays)
export const socialOverview = read('social','overview',entries.socialOverview)
export const socialTypeCounts = read('social','type-counts',entries.socialTypeCounts)
export const fetchDiaryOverview = read('diary','overview',diaries.fetchDiaryOverview)
export const fetchWishlist = read('wishlist','overview',wishes.fetchWishlist)
export const fetchWishLogs = read('wishlist','log-page',wishes.fetchWishLogs)
export const saveDiaryDay = write(['diary','home'],diaries.saveDiaryDay)
export const deleteDiary = write(['diary','home'],diaries.deleteDiary)
export const setDiaryArchived = write(['diary','home'],diaries.setDiaryArchived)
export const saveWish = write(['wishlist','home'],wishes.saveWish)
export const saveWishLog = write(['wishlist','home'],wishes.saveWishLog)
export const deleteWish = write(['wishlist','home'],wishes.deleteWish)
export const deleteWishLog = write(['wishlist','home'],wishes.deleteWishLog)
export const setWishArchived = write(['wishlist','home'],wishes.setWishArchived)
export const abandonWish = write(['wishlist','home'],wishes.abandonWish)
export async function createBackupFile(options = {}) {
  const result = await (await import('./local/backups')).backupNow(options)
  void enqueueWebDav(result.id).catch(() => {})
  return result
}
export { createBackupFile as backupNow }

export function startLocalArchiveMaintenance(notice) {
  if (!appStore.localArchive) return () => {}
  const stopTabs = startLocalTabUpdates()
  const stopSync = startSync()
  const stopDav = startWebDav()
  window.addEventListener('xingxuji:archive-mutation', queueSync)
  if (!appStore.direct) void (async () => {
    await reconcilePhotoTrash()
    await cleanupTrash()
    const snapshot = await (await import('./local/backups')).weeklyBackup()
    if (snapshot) void enqueueWebDav(snapshot.id).catch(() => {})
  })().catch(error => notice(error.message))
  return () => {
    stopTabs()
    stopSync()
    stopDav()
    window.removeEventListener('xingxuji:archive-mutation', queueSync)
  }
}

export * from '../lib/data.js'
export * from '../lib/diaryData.js'
export * from '../lib/wishlistData.js'
export * from '../lib/profileData.js'
export * from '../lib/photos.js'
