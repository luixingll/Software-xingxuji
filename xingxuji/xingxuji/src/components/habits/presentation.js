import { BookOpen, Coffee, Dumbbell, Leaf, Moon, Sparkles, Sun } from 'lucide-vue-next'
import { formatCheckTime } from '../../lib/habits.js'

export const habitIcons = [
  { value: 'sparkles', label: '星光', component: Sparkles },
  { value: 'book', label: '阅读', component: BookOpen },
  { value: 'dumbbell', label: '运动', component: Dumbbell },
  { value: 'sun', label: '太阳', component: Sun },
  { value: 'moon', label: '月亮', component: Moon },
  { value: 'leaf', label: '叶子', component: Leaf },
  { value: 'coffee', label: '咖啡', component: Coffee },
]

export const windowLabel = record => {
  const { check_window_start: start, check_window_end: end } = record
  if (!start || !end) return ''
  return `${start.slice(0, 5)}–${end.slice(0, 5)}`
}

export function checkinLabel(record) {
  const time = formatCheckTime(record.check_time)
  const timePrefix = time ? `${time} ` : ''
  if (record.status === 'on_time') return `${timePrefix}按时完成`
  if (record.status !== 'late') return ''
  const expected = windowLabel(record)
  return `${timePrefix}超时打卡${expected ? ` · 应 ${expected}` : ''}`
}
