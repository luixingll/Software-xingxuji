const ttl = 5 * 60_000
const maxEntries = 48
const cache = new Map()

export function cachedPage(scope, key, load) {
  const id = JSON.stringify([scope, key])
  const saved = cache.get(id)
  if (saved && saved.expires > Date.now()) {
    cache.delete(id)
    cache.set(id, saved)
    return saved.promise
  }
  const promise = Promise.resolve().then(load).catch(error => {
    if (cache.get(id)?.promise === promise) cache.delete(id)
    throw error
  })
  cache.set(id, { promise, expires: Date.now() + ttl, module: key[0] })
  while (cache.size > maxEntries) cache.delete(cache.keys().next().value)
  return promise
}

export function invalidatePages(...modules) {
  for (const [key, item] of cache) if (!modules.length || modules.includes(item.module)) cache.delete(key)
}
