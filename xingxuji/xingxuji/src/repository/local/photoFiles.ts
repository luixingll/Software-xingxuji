import { appStore } from '../../stores/appStore.js'
import { compressImage } from '../../lib/compressImage.js'
import { imageKitMetadata, imageKitPhotoId } from '../../lib/imageKitIdentity.js'
import { photoPathMatches } from '../../lib/photoRecords.js'
import { thumbnailOptions, thumbnailBytes } from '../../lib/photoThumbnails.js'
import { openArchiveDb } from './db'
import { archiveFiles } from './platformFiles'
import { activeArchiveId, assertArchive } from './index'
import { purgedRecordData } from './model'
import { type Entity, type ModuleName, uuidPattern } from '../types'

export const photoTables: Record<string, ModuleName> = {
  book:'book_record', exercise:'sport_record', contact:'contacts', essay:'essay_record', movie: 'movie_record', trip: 'travel_record', social: 'social_record',
  diary: 'diary_entry', 'wish-cover': 'wishlist', 'wish-log': 'wishlist_logs',
}
export type PhotoFile = {
  profile_id: string, kind: string, ref_id: string, uuid: string, original: string | null,
  thumbnail: string, thumb_dirty: number, deleted_at: string | null
}
const trashPath = (path: string) => 'trash/' + path
export const photoDirectoryPath = /^(?:trash\/)?photos\/\d{4}\/[0-9a-f-]{36}_(?:origin|thumb)\.webp$/i
const webp = (blob: Blob) => blob.slice(0, blob.size, 'image/webp')
export const keepLocalPhotoOriginal = appStore.localArchive

function parts(kind: string, path: string) {
  if (!Object.hasOwn(photoTables, kind) || !photoPathMatches(path, 'demo')) throw new Error('本地照片标识无效。')
  const [_, refId, file] = path.split('/')
  return { refId, uuid: file.slice(0, -5) }
}

async function lookup(kind: string, path: string) {
  const { refId, uuid } = parts(kind, path)
  const db = await openArchiveDb()
  const [file] = await db.select<PhotoFile>('SELECT * FROM photo_files WHERE profile_id=? AND kind=? AND ref_id=? AND uuid=?',
    [activeArchiveId.value, kind, refId, uuid])
  return file
}

export async function savePhotoFile(kind: string, path: string, blob: Blob, onlyThumb = false, expectedProfile = activeArchiveId.value) {
  const { refId, uuid } = parts(kind, path)
  const files = await archiveFiles()
  assertArchive(expectedProfile)
  const previous = await lookup(kind, path)
  if (previous?.deleted_at) return
  const thumb = onlyThumb ? blob : await compressImage(blob,thumbnailOptions)
  await thumbnailBytes(thumb)
  const root = `photos/${new Date().getFullYear()}/${uuid}`
  const originPath = onlyThumb || !keepLocalPhotoOriginal ? null : previous?.original || root + '_origin.webp'
  const thumbPath = previous?.thumbnail || root + '_thumb.webp'
  assertArchive(expectedProfile)
  if (previous && onlyThumb) {
    if (!await files.read(thumbPath)) await files.write(thumbPath, thumb)
    return
  }
  const db = await openArchiveDb()
  const written: string[] = []
  try {
    if (originPath && (!previous?.original || !await files.read(originPath))) {
      await files.write(originPath, blob)
      written.push(originPath)
    }
    await files.write(thumbPath, thumb)
    written.push(thumbPath)
    assertArchive(expectedProfile)
    await db.execute(`INSERT INTO photo_files(profile_id,kind,ref_id,uuid,original,thumbnail,thumb_dirty)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(profile_id,kind,uuid) DO UPDATE SET original=COALESCE(excluded.original,photo_files.original),
      thumbnail=excluded.thumbnail,thumb_dirty=excluded.thumb_dirty`, [expectedProfile, kind, refId, uuid, originPath, thumbPath, onlyThumb ? 0 : 1])
  } catch (error) {
    await Promise.allSettled(written.map(name => files.remove(name)))
    throw error
  }
}

async function activePhotoPath(kind: string, path: string, original: boolean) {
  const file = await lookup(kind, path)
  if (!file || file.deleted_at) return null
  return original ? file.original : file.thumbnail
}

export async function photoBlob(kind: string, path: string, original = true) {
  const stored = await activePhotoPath(kind, path, original)
  const blob = stored && await (await archiveFiles()).read(stored)
  return blob ? webp(blob) : null
}

export async function photoUrl(kind: string, path: string, original = false) {
  const stored = await activePhotoPath(kind, path, original)
  if (!stored) return ''
  const files = await archiveFiles()
  if (appStore.platform.desktop) {
    const { convertFileSrc } = await import('@tauri-apps/api/core')
    return convertFileSrc(await files.uri(stored))
  }
  if (appStore.platform.native) {
    const { Capacitor } = await import('@capacitor/core')
    return Capacitor.convertFileSrc('file://' + await files.uri(stored))
  }
  const blob = await files.read(stored)
  return blob ? URL.createObjectURL(webp(blob)) : ''
}

export async function ownsLegacyPhotos(profile = activeArchiveId.value) {
  const db = await openArchiveDb()
  const [row] = await db.select("SELECT value FROM archive_meta WHERE key='legacy_photo_profile'")
  return row?.value === profile
}

export async function localBackfillPhotos(profile:string) {
  const db = await openArchiveDb()
  const candidates = []
  for (const [kind,table] of Object.entries(photoTables)) {
    const rows = await db.select<PhotoFile & {data:string}>(`SELECT p.*,r.data FROM photo_files p
      JOIN ${table} r ON r.profile_id=p.profile_id AND r.uuid=p.ref_id
      WHERE p.profile_id=? AND p.kind=? AND p.original IS NOT NULL AND p.deleted_at IS NULL AND r.deleted_at IS NULL`,[profile,kind])
    for (const row of rows) {
      const data = JSON.parse(row.data)
      const path = `demo/${row.ref_id}/${row.uuid}.webp`
      const photo = kind === 'wish-cover'
        ? (data.cover_path === path ? { fileId:data.cover_file_id } : null)
        : (data.images ?? data.image_urls ?? data.payload?.images)?.find(photo=>photo?.path===path)
      if (photo && !photo.fileId) candidates.push({ kind,recordId:row.ref_id,path,uuid:row.uuid })
    }
  }
  return candidates
}

export async function auditLocalCloudPhotos(profile:string,owner:string) {
  const db = await openArchiveDb()
  const fileIds = new Set<string>()
  let invalid = 0
  for (const table of new Set(Object.values(photoTables))) {
    const cover = table === 'wishlist'
    const projection = cover
      ? `json_array(json_object('path',json_extract(data,'$.cover_path'),'url',json_extract(data,'$.cover_url'),'fileId',json_extract(data,'$.cover_file_id')))`
      : `coalesce(json_extract(data,'$.images'),json_extract(data,'$.image_urls'),json_extract(data,'$.payload.images'),'[]')`
    let cursor = ''
    for (;;) {
      const rows = await db.select<{uuid:string,refs:string}>(`SELECT uuid,${projection} AS refs FROM ${table}
        WHERE profile_id=? AND deleted_at IS NULL AND uuid>? ORDER BY uuid LIMIT 100`,[profile,cursor])
      for (const row of rows) {
        const refs = JSON.parse(row.refs)
        if (!Array.isArray(refs)) continue
        for (const image of refs) {
          if (!imageKitPhotoId(image?.path)) continue
          const { url,fileId } = imageKitMetadata(image)
          if (!url?.includes('/xingxuji-private/'+owner+'/') || !fileId || fileIds.has(fileId)) invalid++
          if (fileId) fileIds.add(fileId)
        }
      }
      if (rows.length < 100) break
      cursor = rows.at(-1)!.uuid
    }
  }
  return invalid
}

export async function readPhotoSource(source,profile:string) {
  if (!Object.hasOwn(photoTables,source?.kind) || !uuidPattern.test(source?.uuid)) return null
  const [row] = await (await openArchiveDb()).select<PhotoFile>(`SELECT * FROM photo_files
    WHERE profile_id=? AND kind=? AND uuid=? AND original IS NOT NULL AND deleted_at IS NULL`,[profile,source.kind,source.uuid])
  const blob = row && validPhotoFile(row) ? await (await archiveFiles()).read(row.original!) : null
  return blob ? webp(blob) : null
}

export async function removePhotoSource(source,profile:string) {
  const db = await openArchiveDb()
  const [row] = await db.select<PhotoFile>('SELECT * FROM photo_files WHERE profile_id=? AND kind=? AND uuid=? AND deleted_at IS NULL',
    [profile,source.kind,source.uuid])
  if (!row || !validPhotoFile(row)) return
  const files = await archiveFiles()
  for (const path of manifestPaths(row)) await files.remove(path)
  await db.execute('DELETE FROM photo_files WHERE profile_id=? AND kind=? AND uuid=? AND deleted_at IS NULL',[profile,source.kind,source.uuid])
}

export async function discardPhotoFiles(kind: string, recordId: string, paths: string[]) {
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  const [row] = await db.select<{ deleted_at: string | null }>(
    `SELECT deleted_at FROM ${photoTables[kind]} WHERE uuid=? AND profile_id=?`, [recordId, profile])
  if (row?.deleted_at) {
    await reconcilePhotoTrash(profile)
    return
  }
  const files = await archiveFiles()
  for (const path of paths) {
    const file = await lookup(kind, path)
    if (!file || file.deleted_at) continue
    for (const relative of [file.original, file.thumbnail]) if (relative) await files.remove(relative)
    await db.execute('DELETE FROM photo_files WHERE profile_id=? AND kind=? AND uuid=?', [profile, kind, file.uuid])
  }
}

let pending = Promise.resolve()
export function reconcilePhotoTrash(profile = activeArchiveId.value) {
  const run = pending.then(async () => {
    const db = await openArchiveDb()
    const files = await archiveFiles()
    const expiry = new Date(Date.now() - 30 * 86400000).toISOString()
    for (const [kind, table] of Object.entries(photoTables)) {
      const changed = await db.select<PhotoFile & { record_deleted: string | null, purged: number }>(`SELECT p.*,r.deleted_at AS record_deleted,r.data=? AS purged
        FROM photo_files p LEFT JOIN ${table} r ON p.ref_id=r.uuid AND p.profile_id=r.profile_id
        WHERE p.profile_id=? AND p.kind=? AND
        (r.data=? OR r.deleted_at IS NOT p.deleted_at OR (p.deleted_at IS NOT NULL AND p.deleted_at<?))`,
        [purgedRecordData, profile, kind, purgedRecordData, expiry])
      for (const file of changed) {
        const paths = [file.original, file.thumbnail].filter(Boolean) as string[]
        const params = [profile, kind, file.uuid]
        const deletedAt = file.record_deleted || file.deleted_at
        if (file.purged || (deletedAt && deletedAt < expiry)) {
          for (const path of paths) {
            await files.remove(path)
            await files.remove(trashPath(path))
          }
          await db.execute('DELETE FROM photo_files WHERE profile_id=? AND kind=? AND uuid=?', params)
        } else {
          for (const path of paths) {
            const other = trashPath(path)
            await files.move(file.record_deleted ? path : other, file.record_deleted ? other : path)
          }
          await db.execute('UPDATE photo_files SET deleted_at=? WHERE profile_id=? AND kind=? AND uuid=?',
            [file.record_deleted, ...params])
        }
      }
    }
  })
  pending = run.catch(() => {})
  return run
}

export function manifestPaths(photo: PhotoFile) {
  return [photo.original, photo.thumbnail].filter(Boolean).map(path => photo.deleted_at ? trashPath(path!) : path!)
}

export function validPhotoFile(photo: Entity): photo is PhotoFile {
  return uuidPattern.test(photo.profile_id) && uuidPattern.test(photo.ref_id) && uuidPattern.test(photo.uuid)
    && Object.hasOwn(photoTables, photo.kind)
    && [photo.thumbnail, ...(photo.original ? [photo.original] : [])].every(path =>
      typeof path === 'string' && photoDirectoryPath.test(path) && path.startsWith('photos/') && path.includes('/' + photo.uuid + '_'))
}
