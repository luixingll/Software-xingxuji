const assetKey = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/
export function imageKitPhotoId(path) {
  const name = typeof path === 'string' ? path.split('/')[2] : ''
  return assetKey.test(name) ? name.slice(0, -5) : ''
}

export function newImageKitPhotoId(id = crypto.randomUUID()) {
  return id.slice(0, 14) + '8' + id.slice(15)
}

export function imageKitMetadata(photo) {
  if (!imageKitPhotoId(photo?.path)) return {}
  let url = ''
  try {
    const parsed = new URL(photo.url)
    if (parsed.origin === 'https://ik.imagekit.io' && !parsed.username && !parsed.password &&
      !parsed.search && !parsed.hash && /^\/[\w-]+\/xingxuji-private\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(?:jpg|png|webp)$/.test(parsed.pathname)) url = parsed.href
  } catch {}
  return { url, ...(url && /^[A-Za-z0-9_-]{1,120}$/.test(photo.fileId ?? '') ? { fileId: photo.fileId } : {}) }
}
