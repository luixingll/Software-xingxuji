export const AVATAR_EDGE = 400
export const AVATAR_MAX_BYTES = 100_000
const localPathPattern = /^local:\/\/avatars\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/i

export async function saveLocalAvatar(profile, id, blob) {
  const path = `local://avatars/${profile}/${id}.webp`
  if (!localPathPattern.test(path)) throw new Error('头像档案路径无效。')
  const { archiveFiles } = await import('../repository/local/platformFiles.ts')
  await (await archiveFiles()).write(path.slice(8),blob)
  return path
}

export async function readLocalAvatar(path, profile) {
  if (!localPathPattern.test(path ?? '') || !path.startsWith(`local://avatars/${profile}/`)) return null
  const { archiveFiles } = await import('../repository/local/platformFiles.ts')
  const blob = await (await archiveFiles()).read(path.slice(8))
  return blob?.size && blob.size <= AVATAR_MAX_BYTES ? blob.slice(0,blob.size,'image/webp') : null
}

export function oldAvatarBlob(value) {
  if (!/^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(value ?? '') || value.length > 140_000) return null
  const blob = new Blob([Uint8Array.from(atob(value.split(',')[1]),value => value.charCodeAt(0))],{type:'image/webp'})
  return blob.size <= AVATAR_MAX_BYTES ? blob : null
}
const qualities = [.9,.76,.63,.49,.35,.22,.12,.06]

export function squareCrop(width, height) {
  const size = Math.min(width, height)
  return { x: (width - size) / 2, y: (height - size) / 2, size }
}

function openImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('无法读取图片，请换一张 JPEG、PNG 或 WebP。'))
    image.src = url
  })
}

export async function compressAvatar(file) {
  if (!(file instanceof Blob) || !file.size || (file.type && !file.type.startsWith('image/'))) throw new Error('请选择有效的图片。')
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  try {
    const image = await openImage(url)
    const { x, y, size } = squareCrop(image.naturalWidth, image.naturalHeight)
    if (!size) throw new Error('图片尺寸无效。')
    canvas.width = canvas.height = AVATAR_EDGE
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前浏览器无法处理头像。')
    context.drawImage(image, x, y, size, size, 0, 0, AVATAR_EDGE, AVATAR_EDGE)
    for (const quality of qualities) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality))
      if (blob?.type !== 'image/webp') throw new Error('当前浏览器无法生成 WebP 头像。')
      if (blob.size > 0 && blob.size <= AVATAR_MAX_BYTES) return blob
    }
    throw new Error('头像无法压缩到 100 KB 以内，请换一张较简单的图片。')
  } finally {
    canvas.width = canvas.height = 0
    URL.revokeObjectURL(url)
  }
}
