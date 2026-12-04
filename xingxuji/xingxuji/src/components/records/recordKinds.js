import { BookOpen, Clapperboard, Dumbbell, Feather, Map, UsersRound } from 'lucide-vue-next'
import { recordStatuses } from '../../lib/wanxiang.js'
import './recordTheme.css'

export const recordKinds = {
  book: {
    name: '开卷拾思',
    label: '阅读',
    icon: BookOpen,
    description: '收下书页里的摘录、笔记与思考。',
    titleLabel: '书名',
    titlePlaceholder: '例如《瓦尔登湖》',
    dateLabel: '开始日期',
    notesLabel: '读书笔记',
  },
  exercise: {
    name: '驰迹赴行',
    label: '运动',
    icon: Dumbbell,
    description: '记下运动的时长、里程和身体感受。',
    titleLabel: '运动类型',
    titlePlaceholder: '例如慢跑',
    dateLabel: '运动日期',
    notesLabel: '运动感受',
  },
  movie: {
    name: '影里观心',
    label: '观影',
    icon: Clapperboard,
    description: '收藏看过的影片和散场后的心情。',
    titleLabel: '影片名',
    titlePlaceholder: '例如《海街日记》',
    dateLabel: '观看日期',
    notesLabel: '观后感',
  },
  trip: {
    name: '远途撷风',
    label: '旅行',
    icon: Map,
    description: '沿着时间线回看走过的路与风景。',
    titleLabel: '目的地',
    titlePlaceholder: '例如大理',
    dateLabel: '出发日期',
    notesLabel: '旅途感悟',
  },
  social: {
    name: '人间留味',
    label: '情谊',
    icon: UsersRound,
    description: '记下吃过的饭、见过的人，和那些没说完的话。',
  },
  essay: { name:'随笔',label:'随笔',icon:Feather,description:'写下路边的风、手中的茶，把心绪轻轻放下。' },
}

export const bookStatuses = recordStatuses.book

export function recordSectionTitle(kind, sectionTitle) {
  const name = recordKinds[kind]?.name
  return name ? `万象留痕 · ${name}` : sectionTitle
}

export function safeImageUrl(value) {
  try {
    const url = new URL(value)
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href
  } catch {
    return ''
  }
  return ''
}
