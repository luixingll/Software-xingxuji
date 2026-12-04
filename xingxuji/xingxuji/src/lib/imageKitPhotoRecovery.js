import { appStore } from '../stores/appStore.js'
import { activeArchiveId } from '../repository/local/activeArchive.ts'
import { cloudUser } from './supabase.js'
import { cancelImageKitDiscard, imageKitRequired, requestImageKitCleanup } from './imageKitPhotos.js'
import { imageKitMetadata, imageKitPhotoId } from './imageKitIdentity.js'
import { imageKitStorage } from './imageKitStorage.js'
import { photoPathMatches, recordPhotoImages } from './photoRecords.js'
import { notifyChanged } from './recordChanges.js'

const week = 7 * 24 * 60 * 60 * 1000
const keyPrefix = 'restore/'
const galleryLimits = { book:9, movie:9, trip:12, exercise:6, social:9, essay:6, diary:6, contact:1, 'wish-log':6 }

function identity() {
  const owner = cloudUser.value?.id
  const scope = appStore.localArchive ? activeArchiveId.value : owner
  return owner && scope ? { owner,scope } : null
}

function matches(entry, account) {
  return Boolean(account && entry.scope === account.scope && entry.owner === account.owner)
}

export function imageKitRemoval(kind,recordId,photo,artwork) {
  const account = identity()
  const id = imageKitPhotoId(photo?.path)
  const metadata = imageKitMetadata(photo)
  if (!account || !id || !metadata.fileId ||
      !photoPathMatches(photo.path,appStore.localArchive ? 'demo' : account.owner,recordId)) return null
  return { ...account,key:keyPrefix+account.scope+'/'+account.owner+'/'+id,id,kind,recordId,
    photo:{ path:photo.path,caption:photo.caption ?? '',...metadata },artwork }
}

export async function rememberImageKitRemovals(entries) {
  const account = identity()
  const expiresAt = Date.now()+week
  await Promise.all(entries.filter(entry=>matches(entry,account)).map(entry =>
    imageKitStorage('receipts','put',{ ...entry, expiresAt })))
  window.dispatchEvent(new Event('xingxuji:imagekit-removals'))
}

export async function pendingImageKitRemovals() {
  const account = identity()
  if (!account) return []
  const removed = (await imageKitStorage('receipts','getAll'))
    .filter(entry=>entry.key.startsWith(keyPrefix) && matches(entry,account))
  const now = Date.now()
  await Promise.all(removed.filter(entry=>entry.expiresAt<=now).map(entry => imageKitStorage('receipts','delete',entry.key)))
  if (!matches(account,identity())) return []
  return removed.filter(entry=>entry.expiresAt>now).sort((a,b)=>b.expiresAt-a.expiresAt)
}

export async function imageKitCleanupCount() {
  const account = identity()
  if (!account) return 0
  const result = await requestImageKitCleanup({ action:'cleanup-status' },account)
  return result.count
}

function restorePatch(record,{ kind,photo,artwork }) {
  if (!record) throw new Error('找不到原记录。请先从回收站恢复记录。')
  if (kind === 'wish-cover') {
    if (record.cover_path === photo.path) return null
    if (record.cover_path || record.cover_url) throw new Error('请先移除记录当前的封面图。')
    return { cover_path:photo.path,cover_url:photo.url,cover_file_id:photo.fileId }
  }
  const field = kind === 'wish-log' ? 'image_urls' : 'images'
  const gallery = record[field] ?? recordPhotoImages(record)
  if (gallery.some(item=>item.path===photo.path)) return null
  const artworkFile = record.payload?.artwork_file
  if (artwork) {
    const slot = kind === 'book' ? 'cover_url' : 'poster_url'
    if (artworkFile || record[slot]) throw new Error('请先移除记录当前的封面图。')
    return { images:[...gallery,photo],[slot]:photo.url,
      payload:{ ...record.payload,artwork_file:photo.path.split('/').at(-1) } }
  }
  const gallerySize = gallery.filter(item=>!artworkFile || item.path?.split('/').at(-1)!==artworkFile).length
  if (gallerySize >= galleryLimits[kind]) throw new Error('照片已满，请留出一个位置后再恢复。')
  return { [field]:[...gallery,photo] }
}

export async function restoreImageKitRemoval(entry) {
  if (!matches(entry,identity()) || entry.expiresAt<=Date.now()) throw new Error('这张照片的撤销期限已结束。')
  const repo = appStore.localArchive ? (await import('../repository/local/index.ts')).localRepository : null
  if (repo) restorePatch(await repo.getRecord(entry.recordId),entry)
  const discard = await cancelImageKitDiscard(entry.id,entry)
  try {
    await requestImageKitCleanup({ action:'restore', id:entry.id, caption:entry.photo.caption,
      artwork:entry.artwork, mediaOnly:Boolean(repo && !imageKitRequired.value) },entry)
  } catch (error) {
    if (discard) {
      const queued = await imageKitStorage('queue','get',discard.key).catch(()=>true)
      if (!queued) await imageKitStorage('queue','put',discard).catch(()=>{})
    }
    if (error.status===409) throw new Error('照片暂时无法恢复，请检查原记录和删除期限。')
    throw error
  }
  if (!matches(entry,identity())) throw new Error('档案或账号已切换，请重新打开设置。')
  if (repo) {
    const record = await repo.getRecord(entry.recordId)
    const patch = restorePatch(record,entry)
    if (patch) await repo.updateRecord(entry.recordId,{ ...patch,expectedUpdatedAt:record.updated_at })
  } else notifyChanged(entry.kind)
  await imageKitStorage('receipts','delete',entry.key)
  window.dispatchEvent(new Event('xingxuji:imagekit-removals'))
}
