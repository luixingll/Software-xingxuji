const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

export function demoFocusHistory(rows, { dateFrom, dateTo, search, archived, page, size }) {
  const term = search.trim().toLowerCase()
  const groups = new Map()
  for (const row of rows) {
    if (row.kind !== 'focus' || row.is_archived !== archived
      || (dateFrom && row.record_date < dateFrom) || (dateTo && row.record_date > dateTo)) continue

    const title = row.title.trim()
    const tags = [...new Set((row.tags ?? []).map(tag => tag?.trim()).filter(Boolean))].sort()
    const legacySubject = String(row.payload?.subject ?? '').trim()
    if (!tags.length && legacySubject) tags.push(legacySubject)
    const key = JSON.stringify([title, tags])
    if (!groups.has(key)) {
      groups.set(key, {
        title, tags, is_archived: archived, duration_sec: 0, record_date: row.record_date,
        latestTime: Date.parse(row.created_at), matches: !term, sessions: [],
      })
    }
    const group = groups.get(key)
    group.duration_sec += row.duration_sec
    if (row.record_date > group.record_date) group.record_date = row.record_date
    group.latestTime = Math.max(group.latestTime, Date.parse(row.created_at))
    group.matches ||= [title, tags.join(' '), row.notes].join(' ').toLowerCase().includes(term)
    group.sessions.push({ id: row.id, record_date: row.record_date, created_at: row.created_at, notes: row.notes ?? '' })
  }

  const matched = [...groups.values()].filter(group => group.matches)
  matched.sort((a, b) => compareText(b.record_date, a.record_date) || b.latestTime - a.latestTime
    || compareText(a.title, b.title) || compareText(JSON.stringify(a.tags), JSON.stringify(b.tags)))
  const visible = matched.slice((page - 1) * size, page * size).map(({ latestTime, matches, ...group }) => {
    group.sessions.sort((a, b) => compareText(a.record_date, b.record_date)
      || Date.parse(a.created_at) - Date.parse(b.created_at) || compareText(a.id, b.id))
    return group
  })
  return { rows: visible, total: matched.length }
}
