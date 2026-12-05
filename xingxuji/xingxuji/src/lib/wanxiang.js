import { localDate } from './dates.js'

export const recordStatuses = {
  book: { reading: '在读', finished: '读完', onhold: '搁置' },
  movie: { watched: '已看完', wishlist: '想看' },
  trip: { visited: '已去过', planned: '计划去' },
}

export function recordStatus(kind, value) {
  if (kind === 'book' && value === 'paused') return 'onhold'
  const options = recordStatuses[kind]
  return options ? (Object.hasOwn(options, value) ? value : Object.keys(options)[0]) : null
}

const rangeDay = (year, month, day) => localDate(new Date(Date.UTC(year, month, day, 12)))
export function wanxiangRange(scope = 'month', month = '', today = localDate()) {
  if (scope === 'all') return { dateFrom: null, dateTo: null }
  if (scope === 'specific' && /^\d{4}$/.test(month)) return { dateFrom:month+'-01-01', dateTo:month+'-12-31' }
  if (scope === 'specific' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) scope='month'
  const [year, number, day] = (scope === 'specific' ? month + '-01' : today).split('-').map(Number)
  if (scope === 'specific') return { dateFrom: month + '-01', dateTo: rangeDay(year, number, 0) }
  const offset = scope === 'year' ? 12 : 1
  const monthIndex = number - 1 - offset
  const maxDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate()
  return { dateFrom: rangeDay(year, monthIndex, Math.min(day, maxDay)), dateTo: today }
}

export const travelExpenseTypes = { hotel:'酒店', food:'饮食', ticket:'门票', shopping:'购物', other:'其他' }
export const travelTotal = rows => (rows ?? []).reduce((sum, row) => sum + Math.round((Number(row.amount) || 0) * 100), 0) / 100
export function cleanExpenses(rows) {
  return rows.filter(row => row.amount !== '' && row.amount != null).map(row => {
    const amount = Number(row.amount)
    if (!Object.hasOwn(travelExpenseTypes,row.category) || !Number.isFinite(amount) || amount < 0 || amount > 9999999999 ||
        Math.abs(amount * 100 - Math.round(amount * 100)) > 0.00001) throw new Error('请输入有效的分项金额，最多两位小数。')
    return { category:row.category, amount, note:row.note.trim() }
  })
}

export const sameArtwork = (photo, filename) => Boolean(filename && photo.path?.split('/').at(-1) === filename)
