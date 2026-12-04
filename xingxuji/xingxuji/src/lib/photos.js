import { appStore } from '../stores/appStore.js'
import { compressImage } from './compressImage.js'
import { cloudAuthAvailable, supabase, user } from './supabase.js'
import { normalizePhotoImages, photoBuckets, photoMaxBytes, photoPathMatches } from './photoRecords.js'
import { localArchiveReady } from '../repository/local/index.ts'
import { discardPhotoFiles, ownsLegacyPhotos, photoBlob, photoUrl, savePhotoFile } from '../repository/local/photoFiles.ts'
import { thumbnailBucket, legacyThumbnailBucket, thumbnailKey, thumbnailOptions } from './photoThumbnails.js'
import { imageKitPhotoId, newImageKitPhotoId } from './imageKitIdentity.js'
import { discardImageKitPhoto, enqueueImageKitPhoto, imageKitSettings, resolveImageKitPhotos } from './imageKitPhotos.js'

export { normalizePhotoImages, recordPhotoImages } from './photoRecords.js'

const photoStore = 'photos'
export const photoSignedLifetime = 15 * 60
const cleanupKey = 'xingxuji:photo-cleanup:'
const keepsOrigin = appStore.localArchive
export const prepareRecordPhoto = file => compressImage(file, keepsOrigin ? undefined : thumbnailOptions)
let localDatabase
let cleanupInFlight

function openPhotoDatabase() {
  if (!localDatabase) {
    localDatabase = new Promise((resolve, reject) => {
      if (!globalThis.indexedDB) {
        reject(new Error('当前浏览器无法保存本地照片，请用支持本地存储的浏览器打开。'))
        return
      }
      const request = indexedDB.open('xingxuji-record-photos', 1)
      request.onupgradeneeded = () => request.result.createObjectStore(photoStore)
      request.onsuccess = () => {
        const database = request.result
        database.onversionchange = () => { database.close(); localDatabase = undefined }
        resolve(database)
      }
      request.onerror = () => reject(request.error)
    }).catch(error => {
      localDatabase = undefined
      throw error
    })
  }
  return localDatabase
}

async function withPhotoStore(mode, action) {
  const database = await openPhotoDatabase()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(photoStore, mode)
    const request = action(transaction.objectStore(photoStore))
    transaction.oncomplete = () => resolve(request?.result)
    transaction.onabort = () => reject(transaction.error ?? new Error('本地照片存储操作失败。'))
  })
}

const localKey = (bucket, path) => `${bucket}/${path}`
const readLegacyPhoto = (kind, path) => withPhotoStore('readonly', store => store.get(localKey(photoBuckets[kind], path)))
export async function readLocalPhoto(kind, path) {
  if (!localArchiveReady()) return readLegacyPhoto(kind, path)
  const saved = await photoBlob(kind, path)
  if (saved || !await ownsLegacyPhotos()) return saved
  const original = await readLegacyPhoto(kind, path)
  if (original) await savePhotoFile(kind, path, original)
  return original ? photoBlob(kind,path) : null
}

export async function localRecordPhotoAvailable(kind,path) {
  return Boolean(imageKitPhotoId(path) || await readLocalPhoto(kind,path))
}

export async function writeLocalPhoto(kind, path, blob) {
  if (!photoBuckets[kind] || !photoPathMatches(path, 'demo') || blob?.type !== 'image/webp' || blob.size <= 0 || blob.size > photoMaxBytes) {
    throw new Error('本地照片文件无效。')
  }
  if (localArchiveReady()) await savePhotoFile(kind, path, blob)
  else await withPhotoStore('readwrite', store => store.put(blob, localKey(photoBuckets[kind], path)))
}

function affectedPaths(images, ownerId, recordId) {
  return [...new Set(images.map(image => image?.path).filter(path => photoPathMatches(path, ownerId, recordId)))]
}

function rememberDiscard(ownerId, bucket, paths) {
  try {
    const key = cleanupKey + ownerId
    const pending = JSON.parse(localStorage.getItem(key) ?? '{}')
    pending[bucket] = [...new Set([...(pending[bucket] ?? []), ...paths])]
    localStorage.setItem(key, JSON.stringify(pending))
  } catch { /* Cleanup can also be retried by the durable database queue. */ }
}

async function queueDiscard(bucket, paths) {
  const result = await supabase.rpc('queue_record_photo_cleanup', { p_bucket_id: bucket, p_paths: paths })
  if (result.error) throw result.error
}

async function retryStagedDiscards(ownerId) {
  const key = cleanupKey + ownerId
  let pending
  try { pending = JSON.parse(localStorage.getItem(key) ?? '{}') } catch { return }
  for (const bucket of new Set(Object.values(photoBuckets))) {
    const paths = pending[bucket]
    if (!Array.isArray(paths) || !paths.length) continue
    for (let start = 0; start < paths.length; start += 50) await queueDiscard(bucket, paths.slice(start, start + 50))
    const current = JSON.parse(localStorage.getItem(key) ?? '{}')
    current[bucket] = (current[bucket] ?? []).filter(path => !paths.includes(path))
    localStorage.setItem(key, JSON.stringify(current))
  }
}

async function flushCleanup(ownerId, recordId) {
  try { await retryStagedDiscards(ownerId) } catch { /* Continue with committed database cleanup jobs. */ }
  const batchSize = 100
  for (;;) {
    let query = supabase.from('record_photo_cleanup').select('bucket_id,path').eq('user_id', ownerId)
    if (recordId) query = query.like('path', `${ownerId}/${recordId}/%`)
    const jobs = await query.order('queued_at').limit(batchSize)
    if (jobs.error) throw jobs.error
    for (const bucket of new Set(Object.values(photoBuckets))) {
      const paths = jobs.data.filter(job => job.bucket_id === bucket).map(job => job.path)
      if (!paths.length) continue
      const removed = await supabase.storage.from(bucket).remove(paths)
      if (removed.error) throw removed.error
      const thumbs = await supabase.storage.from(legacyThumbnailBucket).remove(paths)
      if (thumbs.error) throw thumbs.error
      const currentThumbs = await supabase.storage.from(thumbnailBucket).remove(paths.map(path=>thumbnailKey(ownerId,path)))
      if (currentThumbs.error) throw currentThumbs.error
      const scope = table => table.eq('user_id', ownerId).eq('bucket_id', bucket).in('path', paths)
      const cleared = await scope(supabase.from('record_photo_cleanup').delete())
      if (cleared.error) throw cleared.error
      const remaining = await scope(supabase.from('record_photo_cleanup').select('path')).limit(1)
      if (remaining.error || remaining.data.length) throw remaining.error ?? new Error('照片清理将自动重试。')
    }
    if (jobs.data.length < batchSize) return
  }
}

export async function flushPhotoCleanup(recordId) {
  const ownerId = user.value?.id
  if (!supabase || !ownerId) return
  const earlier = cleanupInFlight?.ownerId === ownerId ? cleanupInFlight.promise.catch(() => {}) : Promise.resolve()
  const job = { ownerId, promise: earlier.then(() => flushCleanup(ownerId, recordId)) }
  cleanupInFlight = job
  try { await job.promise } finally { if (cleanupInFlight === job) cleanupInFlight = undefined }
}

export async function discardRecordPhotos(kind, recordId, images) {
  const bucket = photoBuckets[kind]
  const ownerId = supabase ? user.value?.id : 'demo'
  const paths = affectedPaths(images, ownerId, recordId).filter(path=>!supabase || !imageKitPhotoId(path))
  await Promise.all(images.filter(photo=>imageKitPhotoId(photo?.path) && photoPathMatches(photo.path,ownerId,recordId))
    .map(photo=>discardImageKitPhoto(kind,recordId,photo)))
  if (!bucket || !paths.length) return
  if (!supabase) {
    if (localArchiveReady()) {
      await discardPhotoFiles(kind, recordId, paths)
      return
    }
    await withPhotoStore('readwrite', store => { for (const path of paths) store.delete(localKey(bucket, path)) })
    return
  }
  try { await queueDiscard(bucket, paths) } catch (error) {
    rememberDiscard(ownerId, bucket, paths)
    throw error
  }
  await flushPhotoCleanup(recordId)
}

export async function uploadRecordPhoto(kind, recordId, blob, onProgress = () => {}, imageKit = null, onNotice) {
  if (supabase) {
    const config = imageKitSettings.value ?? imageKit
    if (!config) throw new Error('登录后可上传至云端图床，当前图片仅保存本地')
    return enqueueImageKitPhoto(kind,recordId,blob,config,onProgress,onNotice)
  }
  const bucket = photoBuckets[kind]
  const ownerId = supabase ? user.value?.id : 'demo'
  const id = localArchiveReady() && cloudAuthAvailable && !appStore.direct ? newImageKitPhotoId() : crypto.randomUUID()
  const path = `${ownerId}/${recordId}/${id}.webp`
  if (!bucket || !photoPathMatches(path, ownerId, recordId) || blob?.type !== 'image/webp' || blob.size <= 0 || blob.size > photoMaxBytes) {
    throw new Error('照片需为不超过 500 KB 的 WebP 文件。')
  }
  onProgress(0)
  await writeLocalPhoto(kind, path, blob)
  onProgress(100)
  return { url:'', path, caption: '' }
}

export async function resolvePhotoImages(kind, images, options) {
  const photos = normalizePhotoImages(images)
  const imageKit = resolveImageKitPhotos(kind,photos.filter(photo=>imageKitPhotoId(photo.path)),options)
  const legacy = await resolveStandardPhotos(kind,photos.filter(photo=>!imageKitPhotoId(photo.path)),options)
  const remote = new Map((await imageKit).map(photo=>[photo.path,photo]))
  let next = 0
  return photos.map(photo=>remote.get(photo.path) ?? legacy[next++])
}

async function resolveStandardPhotos(kind, photos,{ thumbnails=true }={}) {
  const ownerId = supabase ? user.value?.id : 'demo'
  const bucket = photoBuckets[kind]
  const paths = affectedPaths(photos, ownerId)
  if (supabase) {
    const signed = new Map()
    if (thumbnails && bucket && paths.length) {
      const keys = new Map(paths.map(path=>[thumbnailKey(ownerId,path),path]))
      const { data } = await supabase.storage.from(thumbnailBucket).createSignedUrls([...keys.keys()],photoSignedLifetime)
      for (const item of data ?? []) if (item.signedUrl) signed.set(keys.get(item.path),item.signedUrl)
      const legacy = paths.filter(path=>!signed.has(path))
      if (legacy.length) {
        const fallback = await supabase.storage.from(legacyThumbnailBucket).createSignedUrls(legacy,photoSignedLifetime)
        for (const item of fallback.data ?? []) if (item.signedUrl) signed.set(item.path,item.signedUrl)
      }
    }
    return photos.map(photo => photo.path ? { ...photo, url:signed.get(photo.path) ?? '',loadOriginal:async()=>'' } : photo)
  }
  const allowed = new Set(paths)
  return Promise.all(photos.map(async photo => {
    if (!photo.path) return appStore.platform.web ? photo : { ...photo, url: '' }
    if (localArchiveReady() && bucket && allowed.has(photo.path)) {
      return { ...photo, url: thumbnails ? await resolveLocalPhoto(kind, photo.path) : '', managed: true,
        loadOriginal: () => resolveLocalPhoto(kind, photo.path, true) }
    }
    const blob = bucket && allowed.has(photo.path) ? await readLocalPhoto(kind, photo.path).catch(() => null) : null
    return { ...photo, url: blob ? URL.createObjectURL(blob) : '' }
  }))
}

async function resolveLocalPhoto(kind, path, original = false) {
  try {
    const url = await photoUrl(kind, path, original)
    if (url) return url
    if (await readLocalPhoto(kind, path)) return await photoUrl(kind, path, original)
  } catch {}
  return ''
}

export function releasePhotoImages(images) {
  for (const { url } of images) if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
}
