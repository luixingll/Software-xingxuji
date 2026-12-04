export function buildImageUrl(value, { width = 400, format = 'webp', quality = 80, original = false, placement = 'query' } = {}) {
  let url
  try { url = new URL(value) }
  catch { return value }
  if (url.origin !== 'https://ik.imagekit.io' || url.searchParams.has('ik-s') || url.searchParams.has('ik-t')) return value
  const transform = original ? 'orig-true' : `w-${width},f-${format},q-${quality}`
  if (placement === 'path') {
    const root = url.pathname.indexOf('/', 1)
    if (root < 0) return value
    const rest = url.pathname.slice(root).replace(/^\/tr:[^/]+/, '')
    url.pathname = `${url.pathname.slice(0, root)}/tr:${transform}${rest}`
    url.search = url.search.replace(/([?&])tr=[^&]*(&|$)/, (_match, prefix, suffix) => suffix ? prefix : '')
  } else {
    const existing = url.search.match(/([?&])tr=[^&]*/)
    url.search = existing ? url.search.replace(existing[0], `${existing[1]}tr=${transform}`) :
      `${url.search}${url.search ? '&' : '?'}tr=${transform}`
  }
  return url.href
}
