import { tau } from './sky.js'

// The catalog is newest first. Each node refers to a half-open interval in
// the same chronological array, including when many records share a date.
const MAX_PERIODS = 12
const LEAF = 36
const levels = ['年', '月', '日']

function period(day, unit) {
  const [year, month, date] = day.split('-')
  if (unit === 0) return year + '年'
  if (unit === 1) return year + '年' + Number(month) + '月'
  return year + '年' + Number(month) + '月' + Number(date) + '日'
}

function splitDates(rows, start, end, unit) {
  const ranges = []
  const size = [4, 7, 10][unit]
  for (let i = start; i < end; i++) {
    const date = rows[i].day.slice(0, size)
    const last = ranges.at(-1)
    if (!last || date !== last.date) ranges.push({ start: i, end: i + 1, date })
    else last.end++
  }
  return ranges
}

function partition(size, limit) {
  const count = Math.min(limit, size)
  return Array.from({ length: count }, (_, i) => [
    Math.floor((i * size) / count),
    Math.floor(((i + 1) * size) / count),
  ])
}

export function timeTree(stars) {
  const rows = [...stars].reverse()
  const positions = new Map(rows.map((s, i) => [s.key, i]))
  function interval(start, end, label, badge) {
    return { start, end, count: end - start, label, badge, children: [], unit: '记录' }
  }
  function calendar(node, unit, spans) {
    node.unit = levels[unit]
    const sameYear = rows[node.start].day.slice(0, 4) === rows[node.end - 1].day.slice(0, 4)
    for (const [a, b] of partition(spans.length, spans.length > MAX_PERIODS ? 6 : MAX_PERIODS)) {
      const start = spans[a].start, end = spans[b - 1].end
      const first = rows[start].day, last = rows[end - 1].day
      const compact = day => unit === 0 ? day.slice(0, 4)
        : unit === 1 ? (sameYear ? Number(day.slice(5, 7)) + '月' : day.slice(2, 7).replace('-', '/'))
          : Number(day.slice(8, 10)) + '日'
      const badge = b === a + 1 ? compact(first)
        : compact(first).replace(/[日月]/, '') + '–' + compact(last)
      const child = interval(start, end, period(first, unit) + (b > a + 1 ? ' 至 ' + period(last, unit) : ''), badge)
      node.children.push(child)
      if (b > a + 1) calendar(child, unit, spans.slice(a, b))
      else if (child.count > LEAF) expand(child, unit + 1)
    }
  }
  function withinDay(node, origin) {
    node.unit = '顺序'
    for (const [a, b] of partition(Math.ceil(node.count / LEAF), 6)) {
      const start = node.start + a * LEAF, end = Math.min(node.end, node.start + b * LEAF)
      const range = start - origin + 1 + '–' + (end - origin)
      const badge = range.length > 9 ? '#' + (start - origin + 1) : range
      const child = interval(start, end, period(rows[start].day, 2) + ' · ' + range, badge)
      node.children.push(child)
      if (child.count > LEAF) withinDay(child, origin)
    }
  }
  function expand(node, firstUnit) {
    for (let unit = firstUnit; unit < 3; unit++) {
      const spans = splitDates(rows, node.start, node.end, unit)
      if (spans.length > 1) return calendar(node, unit, spans)
    }
    // Even a bulk import on one day must be reachable without pagination.
    withinDay(node, node.start)
  }
  const root = interval(0, rows.length, '时间星环', '')
  if (rows.length > 100) {
    const first = rows[0].day, last = rows.at(-1).day
    if (first.slice(0, 4) === last.slice(0, 4)) {
      root.label = period(first, first === last ? 2 : first.slice(0, 7) === last.slice(0, 7) ? 1 : 0)
    }
    const byMonth = rows.length <= 500 && splitDates(rows, 0, rows.length, 1).length <= MAX_PERIODS
    expand(root, byMonth ? 1 : 0)
  }
  function locate(key) {
    const index = positions.get(key), trail = []
    let node = root
    while (node.children.length) {
      node = node.children.find(n => index >= n.start && index < n.end)
      if (!node) break
      trail.push(node)
    }
    return trail
  }
  return { root, rows, locate }
}

// Older records occupy the inner lane. Stagger adjacent lanes and give
// the longer outer circumference more satellites, keeping every record.
export function timeOrbits(stars) {
  const lanes = Math.min(4, Math.ceil(stars.length / 18))
  let offset = 0
  return Array.from({ length: lanes }, (_, i) => {
    const start = offset
    offset = Math.round(stars.length * ((i + 1) / lanes) * (1 - 0.07 * (lanes - i - 1)))
    const items = stars.slice(start, offset)
    return {
      radius: lanes === 1 ? 2.07 : 1.64 + 0.72 * i / (lanes - 1),
      points: items.map((star, j) => ({ star, angle: tau * ((j + (i % 2) / 2) / items.length - 0.25) })),
    }
  })
}

