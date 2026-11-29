import { formatDuration } from '../../utils/format.js'
import { lifeCount, lifeKinds } from '../../lib/review.js'
import { diaryMoods } from '../../lib/diary.js'

export const dash = '—'
export const duration = n => n == null ? dash : formatDuration(n, 'report').text
const value = (n, unit = '') => n == null ? dash : `${n}${unit}`
const count = (n, unit) => n ? value(n, unit) : dash
const rate = n => value(n, '%')
export const periodLabel = (day, annual) => `${day.slice(0,4)} 年${annual ? '' : ` ${Number(day.slice(5,7))} 月`}`
export const chartLabels = (series, annual) => series.map((_,i) => `${i+1}${annual ? '月' : '日'}`)

export function summary(r, annual) {
  const life = lifeCount(r.life)
  return `${annual ? '这一年' : '这个月'}，` + [
    r.focus.count ? `专注了 ${duration(r.focus.sec)}` : '专注暂无记录',
    r.habit.count ? `打卡 ${r.habit.count} 次` : '习惯暂无打卡',
    life ? `留下 ${life} 条生活记录` : '万象留痕暂无记录',
    r.diary.count ? `写下 ${r.diary.count} 篇日记` : '朝夕簿暂无新篇',
    r.wish.fulfilled ? `实现了 ${r.wish.fulfilled} 个愿望` : r.wish.made ? `许下 ${r.wish.made} 个愿望` : '星愿罐暂无新记录',
  ].join('，') + '。'
}

export function cards(r, prev, annual) {
  const life = lifeCount(r.life)
  const change = prev.focus > 0 ? Math.round((r.focus.sec - prev.focus) * 100 / prev.focus) : null
  const comparison = change == null ? '' : change === 0 ? '与上月持平' : `较上月 ${change > 0 ? '↑' : '↓'} ${Math.abs(change)}%`
  return [
    ['专注时长', r.focus.count ? duration(r.focus.sec) : dash, annual ? `专注 ${r.focus.days} 天` : comparison],
    ['习惯打卡', count(r.habit.count,' 次'), `平均达成率 ${rate(r.habit.rate)}`],
    ['万象留痕', count(life,' 条'), Object.entries(lifeKinds).map(([k,name]) => name + (r.life[k] || dash)).join(' · ')],
    ['朝夕簿', count(r.diary.count,' 篇'), `共 ${r.diary.words} 字`],
    [annual ? '已实现愿望' : '星愿罐', r.wish.count ? value(annual ? r.wish.fulfilled : r.wish.count,' 个') : dash,
      `许下 ${r.wish.made} · 实现 ${r.wish.fulfilled}`],
  ]
}

export function moduleSections(r) {
  const f = r.focus, h = r.habit, l = r.life, d = r.diary, w = r.wish
  const moodTotal = Object.values(d.moods).reduce((a,b) => a+b, 0)
  const moods = Object.entries(diaryMoods).filter(([k]) => d.moods[k])
    .map(([k,label]) => `${label} ${Math.round(d.moods[k] * 100 / moodTotal)}%`).join(' · ')
  return [
    ['时光小屋', f.count, [['总时长',duration(f.sec)],['专注天数',value(f.days,' 天')],['专注日均',duration(f.average)],
      ['番茄完成率',rate(f.rate)],['投入最多的科目',f.subject]]],
    ['岁月循记', h.count, [['打卡次数',value(h.count,' 次')],['平均达成率',rate(h.rate)],['准时率',rate(h.onTime)],
      ['最长连续',value(h.streak,' 天')],['坚持最好',h.best],['最需努力',h.least]]],
    ['万象留痕', lifeCount(l), [['阅读',l.book ? `${l.book} 本，读完 ${l.finishedBooks} 本` : dash],
      ['运动',l.exercise ? `${l.exercise} 次，共 ${duration(l.exerciseSec)}` : dash],
      ['观影',l.movie ? `${l.movie} 部，均分 ${value(l.rating)}` : dash],['旅行',count(l.cities,' 城')],
      ['人间留味',count(l.social,' 次')],['情谊花费',l.cost == null ? dash : `¥${Number(l.cost).toFixed(2)}`]]],
    ['朝夕簿',d.count,[['日记篇数',value(d.count,' 篇')],['总字数',value(d.words,' 字')],['平均每篇',value(d.average,' 字')],['心情分布',moods]]],
    ['星愿罐',w.count,[['许下愿望',value(w.made,' 个')],['实现愿望',value(w.fulfilled,' 个')],['当年新愿实现率',rate(w.rate)]]],
  ]
}
