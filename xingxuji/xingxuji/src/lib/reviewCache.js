const reports = new Map()

export function invalidateReviews() { reports.clear() }

export function cachedReview(key, fetch) {
  const item = reports.get(key)
  if (item && Date.now() < item.expires) return item.promise
  const promise = fetch().catch(error => {
    if (reports.get(key)?.promise === promise) reports.delete(key)
    throw error
  })
  if (reports.size >= 32) reports.delete(reports.keys().next().value)
  reports.set(key, { promise, expires: Date.now() + 300000 })
  return promise
}
