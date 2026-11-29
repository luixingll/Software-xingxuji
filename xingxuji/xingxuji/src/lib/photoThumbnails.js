import { photoPathMatches } from './photoRecords.js'

export const thumbnailOptions = Object.freeze({ maxEdge:400, maxBytes:30_000 })
export const thumbnailBucket = 'archive-thumbnails'
export const legacyThumbnailBucket = 'record-thumbnails'

export function thumbnailKey(owner, path) {
  if (!photoPathMatches(path,owner) && !photoPathMatches(path,'demo')) throw Error('照片标识无效。')
  return `${owner}/${path.split('/').at(-1).replace(/\.webp$/,'_thumb.webp')}`
}

export async function thumbnailBytes(blob) {
  if (!blob?.size || blob.size > thumbnailOptions.maxBytes) throw Error('照片缩略图需在 30 KB 以内。')
  const bytes = await blob.arrayBuffer()
  const signature = new TextDecoder().decode(bytes.slice(0,12))
  if (!signature.startsWith('RIFF') || signature.slice(8)!=='WEBP') throw Error('照片缩略图不是有效的 WebP 文件。')
  return bytes
}

export async function uploadThumbnail(client, owner, path, blob, upsert = false) {
  // Native filesystem blobs have no type. ArrayBuffer keeps storage-js on its raw body path.
  return client.storage.from(thumbnailBucket).upload(thumbnailKey(owner,path),await thumbnailBytes(blob),
    { contentType:'image/webp',cacheControl:'60',upsert })
}

export async function downloadThumbnail(client, owner, path) {
  const remote = `${owner}/${path.split('/').slice(1).join('/')}`
  const result = await client.storage.from(thumbnailBucket).download(thumbnailKey(owner,path))
  if (!result.error) return result
  if (!isMissingThumbnail(result.error)) return result
  return client.storage.from(legacyThumbnailBucket).download(remote)
}

export function isMissingThumbnail(error) {
  return ['404','not_found','NoSuchKey'].includes(String(error?.statusCode ?? error?.code))
    || /not found|does not exist/i.test(error?.message ?? '')
}
