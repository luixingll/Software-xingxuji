export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

// Paint the measured lines and chart bitmap at their positions in the report,
// including content below the viewport. This also works from a local HTML file.
export async function reportPng(root) {
  await document.fonts.ready
  const box = root.getBoundingClientRect()
  const pad = 20, footer = 36
  const width = Math.ceil(box.width + 2 * pad), height = Math.ceil(box.height + 2 * pad + footer)
  const scale = Math.min(2, 8192 / height, Math.sqrt(10000000 / (width * height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器无法生成图片。')
  ctx.scale(scale, scale)
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim()
  ctx.fillRect(0, 0, width, height)
  ctx.translate(pad - box.left, pad - box.top)
  const range = document.createRange()
  function paintText(node, style) {
    const chars = node.textContent
    if (!chars.trim()) return
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    ctx.textBaseline = 'middle'
    ctx.fillStyle = style.color
    let line = '', rect
    const flush = () => {
      if (line && rect) ctx.fillText(line, rect.left, rect.top + rect.height / 2)
    }
    let offset = 0
    for (const symbol of chars) {
      range.setStart(node, offset)
      offset += symbol.length
      range.setEnd(node, offset)
      const glyph = range.getBoundingClientRect()
      if (!glyph.width) continue
      if (!rect || Math.abs(glyph.top - rect.top) > 1) {
        flush()
        rect = glyph
        line = ''
      }
      line += symbol
    }
    flush()
  }
  function paint(element) {
    const rect = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    if (!rect.width || !rect.height || style.display === 'none' || style.visibility === 'hidden') return
    ctx.save()
    ctx.globalAlpha *= Number(style.opacity)
    ctx.fillStyle = style.backgroundColor
    ctx.beginPath()
    ctx.roundRect(rect.x, rect.y, rect.width, rect.height, parseFloat(style.borderTopLeftRadius) || 0)
    ctx.fill()
    if (parseFloat(style.borderTopWidth)) {
      ctx.strokeStyle = style.borderTopColor
      ctx.lineWidth = parseFloat(style.borderTopWidth)
      ctx.stroke()
    }
    if (element instanceof HTMLCanvasElement) ctx.drawImage(element, rect.x, rect.y, rect.width, rect.height)
    else for (const child of element.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) paintText(child, style)
      if (child.nodeType === Node.ELEMENT_NODE && !(element.tagName === 'DETAILS' && !element.open && child.tagName !== 'SUMMARY')) paint(child)
    }
    ctx.restore()
  }
  paint(root)
  ctx.fillStyle = '#aa96bc'
  ctx.font = '14px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText('星序集 · 回望', box.left + box.width / 2, box.bottom + footer)
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片生成失败，请重试。')), 'image/png'))
}
