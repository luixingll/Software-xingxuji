import { localDate, parseDate } from './dates.js'
import { normalizePhotoImages, photoLimits } from './photoRecords.js'
import { dateFields } from '../utils/chinadate.js'

export const essayTitle = content => Array.from(content.split(/\r?\n/).find(line => line.trim())?.trim() ?? '').slice(0,36).join('')

export function cleanEssay(input) {
  const content = typeof input.content === 'string' ? input.content.trim() : ''
  if (!content || Array.from(content).length > 20000) throw new Error('请填写随笔正文，最多 20,000 字。')
  const day = input.record_date
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !Number.isFinite(+parseDate(day)) || localDate(parseDate(day)) !== day) throw new Error('请选择有效日期。')
  const rawTags = input.tags ?? []
  if (!Array.isArray(rawTags) || rawTags.some(tag => typeof tag !== 'string' || Array.from(tag.trim()).length > 40)) {
    throw new Error('每个标签最多 40 字。')
  }
  const tags = [...new Set(rawTags.map(tag=>tag.trim()).filter(Boolean))]
  if (tags.length > 30) throw new Error('随笔最多添加 30 个标签。')
  const images = normalizePhotoImages(input.images)
  if (images.length > photoLimits.essay || images.some(photo => !photo.path)) throw new Error('随笔最多上传 9 张本地照片。')
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (Array.from(title).length > 36) throw new Error('随笔标题最多 36 字。')
  return { title:title || essayTitle(content), content, record_date:day, calendar_date:dateFields(day,input.calendar_date), tags, images }
}
