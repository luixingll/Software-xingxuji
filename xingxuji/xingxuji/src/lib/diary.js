import { PAGE_SIZE } from './paging.js'
import { localDate, parseDate, shiftDays } from './dates.js'
import { normalizePhotoImages } from './photoRecords.js'

export const DIARY_PAGE_SIZE = PAGE_SIZE
export const diaryMoods = { great: '很好', good: '不错', calm: '平静', low: '低落', down: '难过' }
export const diaryWeathers = { sunny: '晴', cloudy: '多云', overcast: '阴', rain: '雨', snow: '雪', windy: '风' }
const diaryWords = /[\u3007\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2FFFF}\u{30000}-\u{323AF}]|[A-Za-z]+(?:['’][A-Za-z]+)*/gu
const weekdays = new Intl.DateTimeFormat('zh-CN', { weekday: 'long', timeZone: 'UTC' })

export function diaryWordCount(content) {
  return [...content.matchAll(diaryWords)].length
}

export function diaryWeekday(day) {
  return weekdays.format(parseDate(day))
}

export function diaryDraft(row = {}) {
  return { category_id:row.category_id ?? null,title: row.title ?? '', content: row.content ?? '', mood: row.mood ?? null, weather: row.weather ?? null,
    tags: [...(row.tags ?? [])], is_private: row.is_private ?? Boolean(row.id), images: normalizePhotoImages(row.images),
    calendar_date: row.calendar_date ?? null }
}

export function cleanDiary(draft) {
  const fields = diaryDraft(draft)
  fields.title = fields.title.trim() || null
  if (Array.from(fields.title ?? '').length > 160 || Array.from(fields.content).length > 60000) {
    throw new Error('标题最多 160 字，正文最多 60000 字。')
  }
  fields.tags = [...new Set(fields.tags.map(tag => tag.trim()).filter(Boolean))]
  if (fields.tags.length > 20 || fields.tags.some(tag => Array.from(tag).length > 30)) throw new Error('最多添加 20 个标签，每个标签最多 30 字。')
  if ((fields.mood && !Object.hasOwn(diaryMoods, fields.mood)) || (fields.weather && !Object.hasOwn(diaryWeathers, fields.weather))) {
    throw new Error('请选择有效的心情和天气。')
  }
  if (fields.images.length > 9 || fields.images.some(image => !image.path)) throw new Error('每篇日记最多上传 9 张照片。')
  return { ...fields, word_count: diaryWordCount(fields.content) }
}

export function diaryHasContent(draft) {
  return Boolean(draft.title?.trim() || draft.content.trim() || draft.mood || draft.weather || draft.tags.length || draft.images.length)
}

export function diaryCalendarDays(month) {
  const first = parseDate(month)
  const offset = (first.getUTCDay() + 6) % 7
  const last = new Date(first)
  last.setUTCMonth(last.getUTCMonth() + 1, 0)
  const length = Math.ceil((offset + last.getUTCDate()) / 7) * 7
  return Array.from({ length }, (_, i) => {
    const date = localDate(shiftDays(first, i - offset))
    return { date, day: Number(date.slice(-2)), inMonth: date.slice(0, 7) === month.slice(0, 7) }
  })
}

export function searchParts(value, term) {
  const query = term.trim()
  if (!query) return [{ text: value, match: false }]
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = []
  let cursor = 0
  for (const match of value.matchAll(new RegExp(escaped, 'giu'))) {
    if (match.index > cursor) parts.push({ text: value.slice(cursor, match.index), match: false })
    parts.push({ text: match[0], match: true })
    cursor = match.index + match[0].length
  }
  if (cursor < value.length) parts.push({ text: value.slice(cursor), match: false })
  return parts
}

export function markdownInline(text) {
  const parts = []
  let cursor = 0
  for (const match of text.matchAll(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g)) {
    if (cursor < match.index) parts.push({ text: text.slice(cursor, match.index) })
    parts.push({ text: match[1] ?? match[2], bold: true })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) })
  return parts
}

export function diaryMarkdown(content) {
  const blocks = []
  let last = null
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) {
      last = null
      continue
    }
    if (/^\s*---+\s*$/.test(line)) {
      blocks.push({ type:'hr', lines:[] })
      last = null
      continue
    }
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+)$/)
    if (heading) {
      blocks.push({ type:'h4',lines:[heading[1]] })
      last = null
      continue
    }
    const quote = line.match(/^\s*>\s?(.*)$/)
    const item = line.match(/^\s*(?:([-+*])|(\d+)\.)\s+(.*)$/)
    const type = quote ? 'blockquote' : item ? (item[1] ? 'ul' : 'ol') : 'p'
    if (last?.type !== type) {
      last = { type, lines: [] }
      blocks.push(last)
    }
    last.lines.push(quote ? quote[1] : item ? item[3] : line)
  }
  return blocks
}

// List and search snippets can start or end in the middle of an emphasis span.
export function journalPreview(content) {
  return diaryMarkdown(content || '').flatMap(({type,lines}) => lines.map((line,index) => {
    const prefix = type==='ul' ? '• ' : type==='ol' ? (index+1)+'. ' : type==='blockquote' ? '│ ' : ''
    return markdownInline(prefix+line).map(part => {
      const clipped = !part.bold && /\*\*|__/.test(part.text)
      return {text:clipped ? part.text.replace(/\*\*|__/g,'') : part.text,bold:!!part.bold || clipped || type==='h4'}
    })
  }))
}

export function localDiaryOverview(rows, { today, month, term, filter, page, archivePage,categoryId,dateFrom,dateTo }) {
  const active = rows.filter(row => !row.is_archived)
  const activeDates = new Set(active.map(row => row.entry_date))
  let streak = 0
  for (let day = today; activeDates.has(day); day = localDate(shiftDays(parseDate(day), -1))) streak++
  const query = term.toLowerCase()
  const matches = rows.filter(row => (!categoryId||row.category_id===categoryId)&&(!dateFrom||row.entry_date>=dateFrom)&&(!dateTo||row.entry_date<=dateTo)&& (filter !== 'photos' || row.images.length) && (filter !== 'tags' || row.tags.length)
    && (!query || (row.title ?? '').toLowerCase().includes(query) || row.content.toLowerCase().includes(query)))
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date))

  function section(archived, number) {
    const filtered = matches.filter(row => row.is_archived === archived)
    const selected = number ? filtered.slice((number - 1) * DIARY_PAGE_SIZE, number * DIARY_PAGE_SIZE) : []
    return { total: filtered.length, rows: selected.map(({ content, ...row }) => {
      const from = query ? Math.max(0, content.toLowerCase().indexOf(query) - 20) : 0
      const to = from + 58
      const excerpt = `${from ? '…' : ''}${content.slice(from, to)}${to < content.length ? '…' : ''}`
      return { ...row, excerpt }
    }) }
  }
  const todayRow = rows.find(row => row.entry_date === today)
  return {
    today: todayRow ? { id: todayRow.id, word_count: todayRow.word_count, is_archived: todayRow.is_archived } : null,
    stats: { monthly: active.filter(row => row.entry_date.startsWith(today.slice(0, 7))).length, streak,
      total: active.length, words: active.reduce((count, row) => count + row.word_count, 0) },
    dates: [...activeDates].filter(date => date.startsWith(month.slice(0, 7))).sort(),
    active: section(false, page), archived: section(true, archivePage),
  }
}
