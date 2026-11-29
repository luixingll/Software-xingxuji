import { photoBuckets, photoMaxBytes, photoPathMatches, recordPhotoImages } from './photoRecords.js'
import { discardRecordPhotos, readLocalPhoto, writeLocalPhoto } from './photos.js'

export async function exportLocalPhotoFiles(backup, records) {
  const files = {}
  for (const row of records) {
    for (const { path } of recordPhotoImages(row)) {
      if (!photoPathMatches(path, 'demo', row.id)) continue
      const blob = await readLocalPhoto(row.kind, path)
      if (!blob) continue
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let binary = ''
      for (let offset = 0; offset < bytes.length; offset += 16384) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384))
      }
      files[path] = btoa(binary)
    }
  }
  if (Object.keys(files).length) backup.photoFiles = files
  return backup
}

function backupBlob(value) {
  if (typeof value !== 'string' || !value.length || value.length > Math.ceil(photoMaxBytes / 3) * 4) {
    throw new Error('备份中的照片文件格式或大小无效。')
  }
  let raw
  try { raw = atob(value) } catch { throw new Error('备份中的照片编码无效。') }
  if (raw.slice(0, 4) !== 'RIFF' || raw.slice(8, 12) !== 'WEBP' || raw.length > photoMaxBytes) {
    throw new Error('备份中的照片不是有效的 WebP 文件。')
  }
  return new Blob([Uint8Array.from(raw, letter => letter.charCodeAt(0))], { type: 'image/webp' })
}

export async function restoreLocalPhotoFiles(rows, current, files, persist) {
  if (files !== undefined && (!files || typeof files !== 'object' || Array.isArray(files))) {
    throw new Error('备份中的照片文件列表无效。')
  }
  const previous = new Map(current.map(row => [row.id, row]))
  const created = []
  try {
    for (const row of rows) {
      if (!Object.hasOwn(photoBuckets, row.kind)) continue
      const before = previous.get(row.id)
      const images = []
      let unavailable = false
      for (const photo of recordPhotoImages(row)) {
        if (!photo.path) {
          images.push(photo)
          continue
        }
        if (!photoPathMatches(photo.path, 'demo')) {
          unavailable = true
          continue
        }
        const path = `demo/${row.id}/${photo.path.split('/').at(-1)}`
        if (await readLocalPhoto(row.kind, path)) {
          images.push({ ...photo, url: '', path })
        } else if (Object.hasOwn(files ?? {}, photo.path)) {
          await writeLocalPhoto(row.kind, path, backupBlob(files[photo.path]))
          created.push({ row, path })
          images.push({ ...photo, url: '', path })
        } else unavailable = true
      }
      if (row === before) continue
      if (unavailable) {
        const keep = new Set(images.filter(photo => photo.path).map(photo => photo.path))
        images.push(...recordPhotoImages(before).filter(photo => photo.path && !keep.has(photo.path)))
      }
      row.images = images
    }
    await persist(rows)
  } catch (error) {
    await Promise.allSettled(created.map(({ row, path }) => discardRecordPhotos(row.kind, row.id, [{ path }])))
    throw error
  }
  await Promise.allSettled(rows.filter(row => row !== previous.get(row.id) && Object.hasOwn(photoBuckets, row.kind)).map(row => {
    const retained = new Set(row.images.map(photo => photo.path))
    const removed = recordPhotoImages(previous.get(row.id)).filter(photo => photo.path && !retained.has(photo.path))
    return discardRecordPhotos(row.kind, row.id, removed)
  }))
}
