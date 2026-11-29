import { normalizePhotoImages, photoLimits } from './photoRecords.js'
import { dateFields } from '../utils/chinadate.js'
const contactIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export const socialTypes = { meal: '聚餐', meet: '见面', call: '通话', other: '其他' }
export const socialFeelingLimit = 40
export const socialPersonLimit = 40
export const socialCustomTypeLimit = 20

export function socialTypeLabel({ type, custom_type }) {
  if (type === 'other' && typeof custom_type === 'string' && custom_type.trim()) return custom_type.trim()
  return socialTypes[type]
}

export function cleanNames(values) {
  if (!Array.isArray(values) || values.some(value => typeof value !== 'string')) throw new Error('请填写有效的参与人。')
  const names = [...new Set(values.map(value => value.trim()).filter(Boolean))]
  if (names.length > 50 || names.some(name => Array.from(name).length > socialPersonLimit)) throw new Error('参与人最多 50 位，每个名字最多 40 字。')
  return names
}

export function cleanSocialRecord(row) {
  const title = row.title?.trim()
  if (!title || Array.from(title).length > 160) throw new Error('请填写标题，最多 160 字。')
  const type = row.type ?? 'meal'
  if (!Object.hasOwn(socialTypes, type)) throw new Error('请选择有效的情谊类型。')
  if (row.custom_type != null && typeof row.custom_type !== 'string') throw new Error('请填写有效的自定义类型。')
  const customType = type === 'other' ? row.custom_type?.trim() || null : null
  if (customType && Array.from(customType).length > socialCustomTypeLimit) throw new Error('自定义类型最多 20 字。')
  const day = new Date(`${row.record_date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.record_date) || !Number.isFinite(day.getTime())
    || day.toISOString().slice(0, 10) !== row.record_date) throw new Error('请选择有效日期。')
  const cost = row.cost == null || row.cost === '' ? null : Number(row.cost)
  if (cost !== null && (!Number.isFinite(cost) || cost < 0 || cost > 999999999999.99)) throw new Error('请填写有效的非负花费。')
  const feeling = (row.feeling ?? '').trim()
  if (Array.from(feeling).length > socialFeelingLimit) throw new Error('感受最多 40 字。')
  const images = normalizePhotoImages(row.images)
  const inputIds = row.contact_ids ?? []
  if (!Array.isArray(inputIds) || inputIds.length > 50 ||
    inputIds.some(id => typeof id !== 'string' || !contactIdPattern.test(id))) throw new Error('请选择有效的好友。')
  const contactIds = [...new Set(inputIds)]
  if (images.length > photoLimits.social) throw new Error('情谊记录最多保存 9 张照片。')
  return { title, type, custom_type: customType, record_date: row.record_date,
    calendar_date: dateFields(row.record_date,row.calendar_date), people: cleanNames(row.people ?? []), contact_ids:contactIds,
    location: (row.location ?? '').trim(), cost: cost === null ? null : Math.round(cost * 100) / 100,
    feeling, content: (row.content ?? '').trim(), images, tags: [...new Set((row.tags ?? []).map(tag => tag.trim()).filter(Boolean))] }
}

export function demoSocialOverview(rows, { date, type, person, archived, monthOnly, dateFrom, dateTo, page }, pageSize) {
  const month = date.slice(0, 7)
  const year = date.slice(0, 4)
  const available = rows.filter(row => row.kind === 'social' && row.is_archived === archived)
  const personRows = available.filter(row => !person || row.people.includes(person))
  const filtered = personRows.filter(row => !type || row.type === type)
  const thisMonth = filtered.filter(row => row.record_date.startsWith(month))
  const thisYear = filtered.filter(row => row.record_date.startsWith(year))
  const meetings = personRows.filter(row => person && ['meal', 'meet'].includes(row.type) && row.record_date.startsWith(year))
  const people = new Map()
  for (const row of thisYear) for (const name of row.people) people.set(name, (people.get(name) ?? 0) + 1)
  const totalCost = records => {
    const values = records.filter(record => record.cost !== null && record.cost !== undefined)
    return values.length ? values.reduce((total, row) => total + Math.round(Number(row.cost) * 100), 0) / 100 : null
  }
  const listing = (monthOnly ? thisMonth : filtered).filter(row=>(!dateFrom||row.record_date>=dateFrom)&&(!dateTo||row.record_date<=dateTo))
    .sort((a, b) => b.record_date.localeCompare(a.record_date)
    || Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id))
  return { total: listing.length, rows: listing.slice((page - 1) * pageSize, page * pageSize), monthlyCount: thisMonth.length,
    monthlyCost: totalCost(thisMonth), yearlyCost: totalCost(thisYear), meetingCount: meetings.length,
    lastMeeting: meetings.map(row => row.record_date).sort().at(-1) ?? null,
    topPeople: [...people].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, 3) }
}
