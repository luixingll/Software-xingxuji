import { categoryFor } from '../../lib/categories.js'
import { recordStatuses } from '../../lib/wanxiang.js'
import { coverImages } from '../../lib/wishlist.js'
import { diaryMoods, diaryWeathers } from '../../lib/diary.js'
import { localDate } from '../../lib/dates.js'

export const systems = [
  {
    id: 'study',
    title: '时光小屋',
    color: '#ffc574',
    type: 'galaxy',
    model: 'M104 · 草帽星系',
    angle: -0.31,
    path: '/study',
    children: ['focus', 'task'],
  },
  {
    id: 'habits',
    title: '岁月循记',
    color: '#64e3bd',
    type: 'galaxy',
    model: '霍格天体 · 环状星系',
    angle: 0.29,
    path: '/habits',
    children: ['habit', 'countdown'],
  },
  {
    id: 'wish',
    title: '星愿罐',
    color: '#ff93bb',
    type: 'galaxy',
    model: 'M51 · 涡状星系',
    angle: -0.36,
    path: '/wishlist',
    children: ['pending', 'fulfilled', 'abandoned'],
  },
  {
    id: 'records',
    title: '万象留痕',
    color: '#9fbaff',
    type: 'galaxy',
    model: 'M101 · 风车星系',
    angle: -0.24,
    path: '/wanxiang',
    children: ['book', 'exercise', 'movie', 'trip', 'social', 'essay'],
  },
  {
    id: 'diary',
    title: '朝夕簿',
    color: '#c09aff',
    type: 'galaxy',
    model: 'NGC 1300 · 棒旋星系',
    angle: 0.43,
    path: '/diary',
    children: [],
  },
]
const giants = {
  saturn: ['土星', '#efd29c'],
  jupiter: ['木星', '#e4a27d'],
  uranus: ['天王星', '#94e8dd'],
  neptune: ['海王星', '#759fff'],
}
// Module identity uses viewing angles as well as colour. Only known
// ringed planets are used, including the different views of the same body.
const definitions = {
  focus: ['专注记录', 'saturn', -0.38, 0.61],
  task: ['待办任务', 'jupiter', 0.24, 0.72],
  habit: ['习惯打卡', 'uranus', 1.07, 0.67],
  countdown: ['重要日', 'neptune', -0.25, 0.68],
  book: ['开卷拾思', 'saturn', -0.36, 0.61],
  exercise: ['驰迹赴行', 'jupiter', 0.18, 0.68],
  movie: ['影里观心', 'neptune', 0.47, 0.64],
  trip: ['远途撷风', 'uranus', -1.03, 0.66],
  social: ['人间留味', 'jupiter', -0.61, 0.87],
  essay: ['随笔', 'saturn', 0.73, 0.82],
  wishDates: ['愿望记录', 'neptune', -0.32, 0.68],
  pending: ['待实现', 'neptune', -0.32, 0.68],
  fulfilled: ['已实现', 'saturn', 0.36, 0.63],
  abandoned: ['暂时放下', 'uranus', 1.19, 0.72],
}
export function world(id) {
  const year = Number(id)
  const [title, type, roll, ratio] = definitions[id] || [
    id + ' 年',
    Object.keys(giants)[year % 4],
    ((year % 11) - 5) * 0.27,
    0.69,
  ]
  const [model, color] = giants[type]
  return { id, title, type, roll, ratio, model, color }
}
export const planets = Object.fromEntries(
  systems.flatMap((s) =>
    (s.id === 'wish' ? [...s.children, 'wishDates'] : s.children).map((id) => [
      id,
      { ...world(id), system: s.id, path: s.id === 'records' ? '/wanxiang/' + id : s.path },
    ]),
  ),
)
export const byId = Object.fromEntries(systems.map((s) => [s.id, s]))
const moduleTitles = { checkin: '习惯打卡', contact: '好友', diary: '日记', wish: '愿望', log: '愿望留痕' }
const parts = (a) =>
  (Array.isArray(a) ? a : String(a || '').split(/[,，、]/))
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim())
const moods = { great: '#ffbf5a', good: '#8ee8b0', calm: '#82caee', low: '#b4affe', down: '#dfa8c6' }
export function hash(str) {
  let h = 17
  for (const ch of String(str)) h = (Math.imul(h, 31) + ch.codePointAt(0)) | 0
  return h >>> 0
}
export function buildAtlas(source, categories = []) {
  const catalog = new Map(categories.map((c) => [c.id, c.name]))
  const parents = new Map(
    source.filter((r) => ['wish', 'habit'].includes(r.kind) && !r.deleted_at).map((r) => [r.id, r]),
  )
  const stars = []
  for (const r of source) {
    const { id, kind } = r
    if (!id || r.deleted_at || (kind !== 'diary' && r.is_private)) continue
    const parent = parents.get(r.parent_id || r.wish_id)
    if ((kind === 'log' || kind === 'checkin') && !parent) continue
    const p = r.payload || {}
    const day =
      r.entry_date ||
      r.plan_date ||
      (kind === 'countdown' && r.end_date) ||
      r.record_date ||
      localDate(new Date(r.created_at))
    const target = parent || r
    const planet =
      kind === 'diary'
        ? day.slice(0, 4)
        : kind === 'wish' || kind === 'log'
          ? ['fulfilled', 'abandoned'].includes(target.status)
            ? target.status
            : 'pending'
          : kind === 'checkin'
            ? 'habit'
            : kind === 'contact'
              ? 'social'
              : kind
    const system = kind === 'diary' ? 'diary' : planets[planet]?.system
    if (!system) continue
    const tag = categoryFor(target.kind, target)
    const group =
      catalog.get(tag) ||
      (!tag && kind === 'diary'
        ? day.slice(5, 7) + '月'
        : kind === 'checkin' || kind === 'habit'
          ? target.title
          : kind === 'focus' || kind === 'task'
            ? r.subject || p.subject
            : kind === 'contact'
              ? '好友录'
              : '') ||
      '未分类'
    const title =
      kind === 'checkin'
        ? parent.title + ' · 打卡'
        : kind === 'log'
          ? parent.title + ' · 留痕'
          : kind === 'diary' ? r.title || day : r.title || r.name || r.content?.slice(0, 36) || moduleTitles[kind] || planets[planet]?.title
    const status =
      recordStatuses[kind]?.[r.status] ||
      { done: '已完成', completed: '已完成', pending: '待完成', fulfilled: '已实现', abandoned: '暂时放下' }[
        r.status
      ] ||
      ''
    const brief = [
      kind === 'wish' ? planets[planet].title : status,
      diaryMoods[r.mood],
      diaryWeathers[r.weather],
      p.author,
      p.director,
      kind === 'book' && p.progress != null ? '进度 ' + p.progress + '%' : '',
      r.duration_sec ? Math.round(r.duration_sec / 60) + ' 分钟' : '',
      p.distance ? p.distance + ' 公里' : '',
      r.content || r.notes || r.note || r.description || p.review || p.itinerary,
    ]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 200)
    stars.push({
      id,
      kind,
      key: kind + ':' + id,
      recordedAt: Date.parse(r.started_at || r.created_at) || 0,
      title,
      day,
      group,
      planet,
      system,
      brief,
      journal: kind === 'diary' ? r.content || '' : '',
      label: moduleTitles[kind] || planets[planet]?.title,
      archived: !!(r.is_archived || parent?.is_archived),
      color: kind === 'diary' ? moods[r.mood] || '#efd5ad' : planets[planet].color,
      known: (r.local_details?.related || []).map((link) => link.kind + ':' + link.id),
      tags: parts(r.tags || r.local_details?.tags),
      people: parts(r.people || p.companions || r.name),
      contacts: parts(r.contact_ids),
      location: r.location || p.city || p.destination || (kind === 'trip' ? title : ''),
      parent: parent?.id || r.task_id || r.linked_study_id,
      completed:
        r.is_completed || ['done', 'completed', 'finished', 'fulfilled', 'watched', 'visited'].includes(r.status),
      status: r.status,
      rating: Number(p.rating) || 0,
      minutes: Math.round((r.duration_sec || 0) / 60),
      distance: Number(p.distance) || 0,
      planned: ['planned', 'wishlist', 'pending'].includes(r.status),
      coords:
        kind === 'trip' && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)
          ? [p.latitude, p.longitude]
          : null,
      progress: p.progress,
      images: kind === 'wish' ? coverImages(r) : (r.images || p.images || r.image_urls || []).slice(0, 3),
      weather: diaryWeathers[r.weather] || '',
    })
  }
  return stars.sort((a, b) => b.day.localeCompare(a.day) || b.recordedAt - a.recordedAt || a.key.localeCompare(b.key))
}
export function filterStars(stars, { year = '', archive = '', plans = true, hidden = [] } = {}) {
  const hide = new Set(hidden)
  return stars.filter(
    (s) =>
      (!year || s.day.startsWith(year)) &&
      (!archive || s.archived === (archive === 'yes')) &&
      (plans || !s.planned) &&
      !hide.has(s.key),
  )
}
// Only the module and date are public. Never copy unknown fields into a locked star.
export function atlasVisibility(stars, locked) {
  return stars.map(s => {
    if (!locked(s.system)) return s
    const label = byId[s.system].title
    return {
      masked: true, key: s.key, id: s.id, kind: s.kind, system: s.system,
      planet: s.system === 'wish' ? 'wishDates' : s.planet,
      day: s.day, label, title: label + ' · ' + s.day,
      color: byId[s.system].color, rating: 0, minutes: 0,
      group: '', brief: '', location: '', people: [], known: [], tags: [], contacts: [], images: [],
    }
  })
}
export function related(star, stars, pairs) {
  if (!star || star.masked) return []
  const linked = new Set(pairs.filter((pair) => pair.includes(star.key)).flat())
  const overlap = (a, b) => a.some((v) => b.includes(v))
  return stars
    .flatMap((s) => {
      if (s.masked || star.key === s.key) return []
      const manual = linked.has(s.key)
      const reason = manual
        ? '手动关联'
        : star.known.includes(s.key) || s.known.includes(star.key)
          ? '愿望关联'
          : star.parent === s.id || s.parent === star.id
            ? '所属记录'
            : star.contacts.includes(s.id) || s.contacts.includes(star.id) || overlap(star.contacts, s.contacts)
              ? '共同好友'
              : overlap(star.people, s.people)
                ? '人物相同'
                : star.location && star.location === s.location
                  ? '同一地点'
                  : overlap(star.tags, s.tags)
                    ? '共同标签'
                    : star.day === s.day
                      ? '同一天'
                      : ''
      return reason ? [{ star: s, reason, manual }] : []
    })
    .sort(
      (a, b) =>
        Number(b.manual) - Number(a.manual) || Number(a.reason === '同一天') - Number(b.reason === '同一天'),
    )
}
export function groupCounts(stars, key) {
  const map = new Map()
  for (const s of stars) map.set(s[key], (map.get(s[key]) || 0) + 1)
  return map
}
export function yearsFor(stars) {
  return [...new Set(stars.map((s) => s.day.slice(0, 4)))].sort().reverse()
}
export function atlasKey(owner) {
  return 'xingxuji:atlas:1:' + owner
}
export function preferences(owner) {
  try {
    return JSON.parse(localStorage.getItem(atlasKey(owner)) || '{}') || {}
  } catch {
    return {}
  }
}
