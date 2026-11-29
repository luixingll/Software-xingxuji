import { photoMaxBytes as PHOTO_MAX_BYTES } from './photoRecords.js'

export { PHOTO_MAX_BYTES }
export const PHOTO_MAX_EDGE = 1600
const webp = 'image/webp'
const qualities = [0.88, 0.76, 0.63, 0.49, 0.34]

function readImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('无法读取这张图片，请尝试 JPEG、PNG 或 WebP。'))
    image.src = url
  })
}

function encode(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob || blob.type !== webp) {
        reject(new Error('当前浏览器无法生成 WebP，请换用支持 WebP 编码的浏览器。'))
        return
      }
      resolve(blob)
    }, webp, quality)
  })
}

export async function compressImage(file, { maxEdge = PHOTO_MAX_EDGE, maxBytes = PHOTO_MAX_BYTES } = {}) {
  if (!(file instanceof Blob) || !file.size || (file.type && !file.type.startsWith('image/'))) {
    throw new Error('请选择有效的图片。')
  }
  const url = URL.createObjectURL(file)
  const canvas = document.createElement('canvas')
  try {
    const image = await readImage(url)
    const { naturalWidth, naturalHeight } = image
    if (!naturalWidth || !naturalHeight) throw new Error('这张图片没有有效的尺寸。')

    const sourceEdge = Math.max(naturalWidth, naturalHeight)
    let targetEdge = Math.min(sourceEdge, maxEdge)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前浏览器无法压缩图片。')

    while (targetEdge >= 1) {
      canvas.width = Math.max(1, Math.round(naturalWidth * targetEdge / sourceEdge))
      canvas.height = Math.max(1, Math.round(naturalHeight * targetEdge / sourceEdge))
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      for (const quality of qualities) {
        const blob = await encode(canvas, quality)
        if (blob.size > 0 && blob.size <= maxBytes) return blob
      }
      targetEdge = Math.floor(targetEdge * 0.8)
    }
    throw new Error('这张图片无法压缩到 500 KB 以内，请换一张图片。')
  } finally {
    canvas.width = 0
    canvas.height = 0
    URL.revokeObjectURL(url)
  }
}
