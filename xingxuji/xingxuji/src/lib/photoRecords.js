import { imageKitMetadata } from './imageKitIdentity.js'

export const photoBuckets = Object.freeze({ book:'record-thumbnails', exercise:'record-thumbnails', contact:'record-thumbnails', essay:'record-thumbnails', movie: 'movie-images', trip: 'travel-images', social: 'social-images',
  'wish-log': 'wishlist-images', 'wish-cover': 'wishlist-covers', diary: 'diary-images' })
export const photoLimits = Object.freeze({ book:10, exercise:6, movie:10, trip:12, social:9, essay:9 })
export const photoMaxBytes = 500_000

const uuidPart = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const managedPath = new RegExp(`^(?:demo|${uuidPart})/${uuidPart}/${uuidPart}\\.webp$`)

export function photoPathMatches(path, ownerId, recordId) {
  if (typeof path !== 'string' || !managedPath.test(path)) return false
  const [owner, record] = path.split('/')
  return owner === ownerId && (recordId === undefined || record === recordId)
}

export function photoHttpUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return ''
  try {
    const url = new URL(value.trim())
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''
  } catch {
    return ''
  }
}

export function normalizePhotoImages(images) {
  if (!Array.isArray(images)) return []
  const seen = new Set()
  const photos = []
  for (const entry of images) {
    const url = photoHttpUrl(typeof entry === 'string' ? entry : entry?.url)
    const path = typeof entry?.path === 'string' && managedPath.test(entry.path) ? entry.path : null
    if ((!url && !path) || (entry?.path && !path)) continue
    const key = path || url
    if (seen.has(key)) continue
    seen.add(key)
    const caption = typeof entry?.caption === 'string' ? Array.from(entry.caption.trim()).slice(0, 240).join('') : ''
    photos.push({ url, path, caption, ...imageKitMetadata({ ...entry, path }) })
  }
  return photos
}

export function recordPhotoImages(entry) {
  if (!entry || !Object.hasOwn(photoBuckets, entry.kind)) return []
  const photos = normalizePhotoImages(Array.isArray(entry.images) ? entry.images : entry.payload?.images)
  return photos
}

