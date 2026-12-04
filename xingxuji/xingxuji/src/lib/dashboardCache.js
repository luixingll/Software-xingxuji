const storageKey = 'xingxuji:dashboard-snapshot:v1'

export function readDashboardSnapshot(scope, day) {
  try {
    const item = JSON.parse(localStorage.getItem(storageKey))
    if (!scope || item?.scope !== scope || item.day !== day || !Number.isFinite(item.savedAt)) return null
    const data = item.summary
    if (!Number.isFinite(data?.focus?.periods?.today?.totalSec) || !Number.isFinite(data.focus.periods.month?.totalSec)
      || !Array.isArray(data.focus.monthTrend) || !Array.isArray(data.recent)) return null
    return item
  } catch { return null }
}

export function writeDashboardSnapshot(scope, day, data) {
  if (!scope) return
  const { focus, recent, recentTotal, newRecords, checkinCount } = data
  const summary = {
    focus: { periods: { today: focus.periods.today, month: focus.periods.month }, monthTrend: focus.monthTrend },
    recent: recent.map(({ id, kind, title, created_at, status, duration_sec }) =>
      ({ id, kind, title, created_at, status, duration_sec })),
    recentTotal, newRecords, checkinCount,
  }
  try { localStorage.setItem(storageKey, JSON.stringify({ scope, day, savedAt: data.fetchedAt, summary })) } catch {}
}

export function clearDashboardSnapshot() {
  try { localStorage.removeItem(storageKey) } catch {}
}
