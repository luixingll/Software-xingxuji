import {matchesCategory} from './categories.js'
import { PAGE_SIZE } from './paging.js'
import { localDate, parseDate } from './dates.js'
import { normalizePhotoImages } from './photoRecords.js'

export const WISH_PAGE_SIZE = PAGE_SIZE
export const wishCategories = ['想做', '想去', '想拥有']
export const wishPriorities = { low: '低', normal: '普通', high: '高' }
export const wishGroups = { upcoming: '近期待实现', past: '已到期', someday: '随缘待实现', fulfilled: '已实现', archived: '已归档' }
const validMonth = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/

export function wishGroup(wish, today = localDate()) {
  if (wish.is_archived) return 'archived'
  if (wish.status === 'fulfilled') return 'fulfilled'
  if (!wish.target_month) return 'someday'
  if (wish.local_details?.targetDay) return wish.local_details.targetDay < today ? 'past' : 'upcoming'
  return wish.target_month < today.slice(0, 7) ? 'past' : 'upcoming'
}

export function wishTime(wish, today = localDate()) {
  if (wish.status === 'fulfilled') return `实现于 ${localDate(new Date(wish.fulfilled_at))}`
  if (wish.status === 'abandoned') return '暂时放下'
  if (!wish.target_month) return '随缘 · 无期限'
  if (wish.local_details?.targetDay) {
    const days = (parseDate(wish.local_details.targetDay)-parseDate(today))/86_400_000
    return days < 0 ? '已到期 · 慢慢来' : days === 0 ? '今天到期' : days <= 7 ? `还剩 ${days} 天` : wish.local_details.targetDay+' 到期'
  }
  if (wish.target_month < today.slice(0, 7)) return '已到期 · 慢慢来'
  const end = parseDate(`${wish.target_month}-01`)
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  const days = (end - parseDate(today)) / 86_400_000
  return `还有 ${days} 天`
}

export function coverImages(wish) {
  if (!wish?.cover_path && !wish?.cover_url) return []
  return normalizePhotoImages([{ path: wish.cover_path, url:wish.cover_url,fileId:wish.cover_file_id,caption: '' }])
}

export function cleanWish(draft, photos) {
  const title = draft.title.trim()
  if (!title || Array.from(title).length > 160) throw new Error('请填写愿望标题，最多 160 字。')
  if (!wishCategories.includes(draft.category)) throw new Error('请选择有效分类。')
  if (!Object.hasOwn(wishPriorities, draft.priority)) throw new Error('请选择优先级。')
  const targetMonth = draft.time_type === 'dated' ? draft.target_month || null : null
  if (targetMonth && !validMonth.test(targetMonth)) throw new Error('请选择有效的月份。')
  const description = draft.description.trim()
  if (Array.from(description).length > 6000) throw new Error('备注最多 6000 字。')
  const [cover] = normalizePhotoImages(photos)
  return { title, category: draft.category, priority: draft.priority, description,
    time_type: targetMonth ? 'dated' : 'someday', target_month: targetMonth,
    ...(Object.hasOwn(draft,'target_calendar') ? { target_calendar: targetMonth ? draft.target_calendar : null } : {}),
    cover_path: cover?.path ?? null, cover_url: cover?.url || null,
    ...(cover?.fileId ? { cover_file_id:cover.fileId } : {}) }
}

export function cleanWishLog(content, photos, allowEmpty) {
  const text = content.trim()
  if (Array.from(text).length > 6000) throw new Error('感受最多 6000 字。')
  const images = normalizePhotoImages(photos)
  if (images.length > 9 || images.some(photo => !photo.path)) throw new Error('每条记录最多上传 9 张照片。')
  if (!allowEmpty && !text && !images.length) throw new Error('请写一点感受，或上传一张照片。')
  return { content: text, image_urls: images }
}

export const canDrawWish = wish => wish.status === 'pending' && wish.time_type === 'someday' && !wish.is_archived

export function newestFirst(a, b) {
  const aTime = Date.parse(a.created_at)
  const bTime = Date.parse(b.created_at)
  return bTime - aTime || b.id.localeCompare(a.id)
}

export function localWishOverview(wishes, logs, today, category, pages,{categoryId,dateFrom,dateTo,status,archived}={}) {
  const categories = Object.fromEntries(wishCategories.map(name => [name, 0]))
  const grouped = {}
  const eligible = wishes.filter(canDrawWish)
  for (const wish of wishes) {
    categories[wish.category]++
    const day=wish.created_at?.slice(0,10)
    if ((category && wish.category !== category)||!matchesCategory('wish',wish,categoryId)||(dateFrom&&day<dateFrom)||(dateTo&&day>dateTo)||(status&&wish.status!==status)||(archived!=null&&Boolean(wish.is_archived)!==archived)) continue
    const group = wishGroup(wish, today)
    const groupRows = grouped[group] ??= []
    groupRows.push(wish)
  }
  const groups = {}
  for (const [group, rows] of Object.entries(grouped)) {
    const page = pages[group]
    const ordered = rows.sort((a, b) => {
      if (group === 'upcoming' && a.target_month !== b.target_month) return a.target_month.localeCompare(b.target_month)
      if (group === 'past' && a.target_month !== b.target_month) return b.target_month.localeCompare(a.target_month)
      if (group === 'fulfilled' && a.fulfilled_at !== b.fulfilled_at) return Date.parse(b.fulfilled_at) - Date.parse(a.fulfilled_at)
      return newestFirst(a, b)
    })
    const pageRows = page > 0 ? ordered.slice((page - 1) * WISH_PAGE_SIZE, page * WISH_PAGE_SIZE) : []
    groups[group] = { total: rows.length, rows: pageRows.map(wish => {
      const journal = logs.filter(log => log.wish_id === wish.id).sort(newestFirst)
      return { ...wish, latestContent: journal.find(log => log.content)?.content,
        latestPhotos: journal.find(log => log.image_urls.length)?.image_urls ?? [] }
    }) }
  }
  return { groups, stats: { total: wishes.length, fulfilled: wishes.filter(wish => wish.status === 'fulfilled').length, categories,
    randomCount: eligible.length, onlyRandomId: eligible.length === 1 ? eligible[0].id : null } }
}
