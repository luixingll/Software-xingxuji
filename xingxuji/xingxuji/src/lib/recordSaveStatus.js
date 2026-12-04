import { shallowRef } from 'vue'
import { activeArchiveId } from '../repository/local/activeArchive.ts'
import { cloudUser, cloudBound, supabase } from './supabase.js'
import { imageKitSettings } from './imageKitPhotos.js'
import { imageKitStorage } from './imageKitStorage.js'
import { imageKitPhotoId, newImageKitPhotoId } from './imageKitIdentity.js'

export const lastRecordSave = shallowRef(null)
export const saveScope = () => JSON.stringify([activeArchiveId.value, cloudUser.value?.id ?? ''])
let batch

// Cover and gallery uploaders finish in the same save. Publish one receipt for the record.
export function reportRecordSave(scope, kind, id, photos, attachments) {
  if (scope !== saveScope()) return
  if (!batch || batch.kind !== kind || batch.id !== id || batch.scope !== scope) {
    const current = { scope, kind, id, photos:[], attachments:[] }
    batch = current
    queueMicrotask(() => {
      if (batch !== current) return
      batch = null
      if (scope === saveScope()) lastRecordSave.value = current
    })
  }
  batch.photos.push(...photos.map(({path,fileId}) => ({path,fileId})))
  batch.attachments.push(attachments)
}

export async function recordSaveStatus(receipt) {
  const { kind, id, photos } = receipt
  const archive = activeArchiveId.value
  const local = !supabase
  let textSync = !local
  if (local && !cloudBound.value && !imageKitSettings.value) return '已存本机'
  const pending = new Set()
  let synced = !local
  let currentImages = photos
  if (local && archive) {
    const { photoTables } = await import('../repository/local/photoFiles.ts')
    const { openArchiveDb } = await import('../repository/local/db.ts')
    if (!Object.hasOwn(photoTables,kind)) return '已存本机'
    const db = await openArchiveDb()
    const [binding] = await db.select('SELECT account_id,enabled FROM sync_binding WHERE profile_id=?', [archive])
    textSync = Boolean(cloudBound.value && binding?.enabled && (!cloudUser.value || binding.account_id === cloudUser.value.id))
    if (!textSync && !imageKitSettings.value) return '已存本机'
    const [row] = await db.select(`SELECT sync_state,data FROM ${photoTables[kind]} WHERE profile_id=? AND uuid=? AND deleted_at IS NULL`, [archive,id])
    if (!row) return ''
    synced = textSync && row.sync_state === 'synced'
    const data = JSON.parse(row.data)
    currentImages = kind === 'wish-cover' ? [{path:data.cover_path,fileId:data.cover_file_id}] :
      data.images ?? data.image_urls ?? data.payload?.images ?? photos
    const files = await db.select('SELECT uuid,thumb_dirty,original IS NOT NULL AS has_origin FROM photo_files WHERE profile_id=? AND kind=? AND ref_id=? AND deleted_at IS NULL', [archive,kind,id])
    const paths = new Set(currentImages.map(photo=>photo.path))
    for (const file of files) {
      if (paths.has(`demo/${id}/${file.uuid}.webp`) && (textSync && file.thumb_dirty || imageKitSettings.value && file.has_origin)) {
        pending.add(newImageKitPhotoId(file.uuid))
      }
    }
  }
  if ((await Promise.all(receipt.attachments)).includes(false)) return '文字已保存，照片关联失败，请重新打开记录核对'
  const owner = archive || cloudUser.value?.id
  let missingLink = false
  await Promise.all(currentImages.map(async photo => {
    const key = imageKitPhotoId(photo.path)
    if (!key) return
    const [upload, attachment] = await Promise.all([
      imageKitStorage('queue','getKey',owner+'/'+key),
      imageKitStorage('queue','getKey',owner+'/attach/'+key),
    ])
    if (upload || attachment && textSync) { pending.add(key); return }
    if (photo.fileId) return
    if (!local) {
      const stored = await imageKitStorage('receipts','get',owner+'/'+key)
      if (stored?.owner === owner && stored?.attached === true) return
      missingLink = true
      return
    }
    pending.add(key)
  }))
  const hasPhotos = currentImages.some(photo => photo.path || photo.url) || photos.length > 0
  const text = synced ? '文字已同步' : textSync ? '文字已存本机，待同步' : '文字已存本机'
  if (missingLink) return text + '，照片关联状态待核对'
  if (pending.size) return text + '，' + pending.size + ' 张照片待补传'
  if (!hasPhotos) return text
  return synced ? '文字和照片均已同步' : text + '，照片已上传'
}
