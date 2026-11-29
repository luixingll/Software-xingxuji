<script setup>
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import { ArrowRight, ArrowUpRight, BookOpen, CalendarDays, Check, Clock3, Feather, Film, Footprints, Hourglass, MapPin, NotebookPen, Plus, Timer, UsersRound } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import ChartPanel from '../components/LazyChartPanel.js'
import HomeGreeting from '../components/profile/HomeGreeting.vue'
import { dashboardSummary, RECORD_PAGE_SIZE, subscribeEntries } from '../repository/index.ts'
import { localDate, RECORD_TIME_ZONE } from '../lib/dates'
import { birthdayDismissalKey, matchesBirthday } from '../lib/profile.js'
import { accountProfile, formatAccountDuration, profileName } from '../repository/index.ts'
import { user } from '../repository/index.ts'
import { startTaskClock } from '../lib/taskClock.js'
import { isNativeApp } from '../utils/platform.ts'

const now = ref(new Date())
const summary = ref(null)
const error = ref('')
const pending = ref(true)
const activityPage = ref(1)
const activityPages = computed(() => Math.max(1, Math.ceil((summary.value?.recentTotal ?? 0) / RECORD_PAGE_SIZE)))
let loadVersion = 0
let unsubscribe
let stopClock
const dismissedDay = ref('')
const birthdayNotice = ref('')
const today = computed(() => localDate(now.value))
const birthdayGreeting = computed(() => matchesBirthday(accountProfile.value?.birthday_calendar ?? accountProfile.value?.birthday, today.value) && dismissedDay.value !== today.value)
const hourFormat = new Intl.DateTimeFormat('en', { timeZone: RECORD_TIME_ZONE, hour: 'numeric', hourCycle: 'h23' })
const hour = computed(() => Number(hourFormat.format(now.value)))
const greeting = computed(() => hour.value < 6 ? '夜深了' : hour.value < 12 ? '早上好' : hour.value < 18 ? '下午好' : '晚上好')
const dateText = computed(() => new Intl.DateTimeFormat('zh-CN', {
  timeZone: RECORD_TIME_ZONE, month: 'long', day: 'numeric', weekday: 'long',
}).format(now.value))

function readDismissal() {
  if (!user.value) { dismissedDay.value = ''; return }
  try { dismissedDay.value = localStorage.getItem(birthdayDismissalKey(user.value.id)) ?? '' }
  catch { birthdayNotice.value = '当前浏览器无法读取生日问候的关闭状态。' }
}

function syncDismissal(event) {
  if (user.value && event.key === birthdayDismissalKey(user.value.id)) readDismissal()
}

function dismissBirthday() {
  dismissedDay.value = today.value
  if (!user.value) return
  try { localStorage.setItem(birthdayDismissalKey(user.value.id), today.value) }
  catch { birthdayNotice.value = '本次已关闭祝福，当前浏览器无法记住关闭状态。' }
}

const shortcuts = [
  { path: '/study', name: '时光小屋', note: '番茄计时 · 待办任务', icon: Timer, theme: 'violet' },
  { path: '/habits', name: '岁月循记', note: '习惯打卡 · 重要日记录', icon: CalendarDays, theme: 'sage' },
  { path: '/wanxiang', name: '万象留痕', note: '阅读·运动·观影·旅行·情谊', icon: BookOpen, theme: 'oat' },
]
const activity = {
  focus: { icon: Timer, type: '专注', path: '/study', theme: 'violet' },
  task: { icon: Check, type: '待办任务', path: '/study', theme: 'violet' },
  habit: { icon: CalendarDays, type: '习惯', path: '/habits', theme: 'sage' },
  checkin: { icon: Check, type: '习惯打卡', path: '/habits', theme: 'sage' },
  countdown: { icon: Hourglass, type: '重要日', path: '/habits', theme: 'oat' },
  book: { icon: BookOpen, type: '阅读', path: '/wanxiang/book', theme: 'oat' },
  exercise: { icon: Footprints, type: '运动', path: '/wanxiang/exercise', theme: 'sage' },
  movie: { icon: Film, type: '观影', path: '/wanxiang/movie', theme: 'violet' },
  trip: { icon: MapPin, type: '旅行', path: '/wanxiang/trip', theme: 'oat' },
  social: { icon: UsersRound, type: '人间留味', path: '/wanxiang/social', theme: 'sage' },
  essay: { icon: Feather, type: '随笔', path: '/wanxiang/essay', theme: 'sage' },
}
const metrics = computed(() => {
  const data = summary.value
  return [
    {
      name: '今日专注时长', value: formatAccountDuration(data?.focus.periods.today.totalSec), icon: Clock3, theme: 'violet', path: '/study',
    },
    { name: '今日打卡数量', value: data?.checkinCount, suffix: '次', icon: CalendarDays, theme: 'sage', path: '/habits' },
    { name: '今日留痕记录', value: data?.newRecords, suffix: '条', icon: Plus, theme: 'oat', path: '/wanxiang' },
  ]
})
const labels = computed(() => summary.value?.focus.monthTrend.map(({ date }) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`) ?? [])
const series = computed(() => summary.value?.focus.monthTrend.map(({ durationSec }) => durationSec) ?? [])
const timeFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: RECORD_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function relativeDate(timestamp) {
  return timeFormat.format(new Date(timestamp))
}

async function loadNext(number) { const summary = await dashboardSummary(number); return { rows: summary.recent } }

async function load() {
  if (document.hidden) return
  const version = ++loadVersion
  now.value = new Date()
  error.value = ''
  if (!summary.value) pending.value = true
  try {
    const result = await dashboardSummary(activityPage.value)
    if (version !== loadVersion) return
    summary.value = result
    if (activityPage.value > activityPages.value) activityPage.value = 1
  } catch {
    if (version === loadVersion) error.value = '暂时无法读取概览，请检查网络后重试。'
  } finally {
    if (version === loadVersion) pending.value = false
  }
}
watch(activityPage, load)
watch(() => user.value?.id, readDismissal, { immediate: true })
onMounted(() => {
  stopClock = startTaskClock(() => { now.value = new Date(); void load() })
  unsubscribe = subscribeEntries(load, { visibility: false })
  window.addEventListener('storage', syncDismissal)
})
onBeforeUnmount(() => {
  loadVersion++
  stopClock?.()
  unsubscribe?.()
  window.removeEventListener('storage', syncDismissal)
})
</script>

<template>
  <div class="dashboard">
    <HomeGreeting :name="profileName" :greeting="greeting" :date-text="dateText" :birthday="birthdayGreeting" @dismiss="dismissBirthday" />
    <p v-if="birthdayNotice" class="muted" role="status">{{ birthdayNotice }}</p>

    <div v-if="error" class="dashboard-error">
      <p class="status-error" role="alert">{{ error }}</p>
      <button type="button" class="btn btn-quiet" @click="load">重新加载</button>
    </div>

    <section class="dashboard-section" aria-labelledby="overview-heading">
      <div class="section-title"><h2 id="overview-heading">今日概览</h2><span class="section-date">{{ dateText }}</span></div>
      <div class="overview-grid">
        <RouterLink v-for="item in metrics" :key="item.name" class="panel overview-card" :to="item.path" :replace="isNativeApp()">
          <span class="palette-icon" :class="item.theme"><component :is="item.icon" :size="20" :stroke-width="1.7" /></span>
          <div class="metric-copy"><div class="metric-title">{{ item.name }}</div>
            <div class="metric-value">
              <strong :class="{ 'metric-duration': !item.suffix }">{{ summary ? item.value : '—' }}</strong>
              <span v-if="item.suffix">{{ item.suffix }}</span>
            </div>
          </div>
          <ArrowUpRight class="overview-arrow" :size="15" aria-hidden="true" />
        </RouterLink>
      </div>
    </section>

    <section class="dashboard-section" aria-labelledby="shortcuts-heading">
      <div class="section-title"><h2 id="shortcuts-heading">快捷入口</h2></div>
      <div class="overview-grid">
        <RouterLink v-for="item in shortcuts" :key="item.name" class="panel shortcut-card" :to="item.path" :replace="isNativeApp()">
          <span class="palette-icon" :class="item.theme"><component :is="item.icon" :size="22" :stroke-width="1.55" /></span>
          <span><strong>{{ item.name }}</strong><small>{{ item.note }}</small></span>
          <ArrowRight :size="17" class="shortcut-arrow" />
        </RouterLink>
      </div>
    </section>

    <div class="dashboard-insights">
      <section class="panel insight-panel" aria-labelledby="trend-heading">
        <div class="insight-heading"><h2 id="trend-heading">本月专注趋势</h2><span v-if="summary" class="tag tabular-nums">{{ formatAccountDuration(summary.focus.periods.month.totalSec) }}</span></div>
        <LoadState v-if="pending" state="loading" kind="chart" />
        <ChartPanel v-else-if="summary" :labels="labels" :seconds="series" type="line" />
      </section>
      <section class="panel insight-panel flows" aria-labelledby="activity-heading">
        <div class="insight-heading"><h2 id="activity-heading">今日动态</h2></div>
        <LoadState v-if="pending" state="loading" />
        <p v-else-if="summary && !summary.recent.length" class="empty-state">完成一次专注、打卡或记录后，动态将在这里出现。</p>
        <PagedFeed v-else-if="summary" tag="ul" row-tag="li" list-class="activity-list" :estimate="68" :first="summary.recent" :total="summary.recentTotal" :load-page="loadNext">
          <template #default="{ row: entry }">
            <div v-if="entry.kind === 'diary'" class="activity-item">
              <span class="palette-icon sage"><NotebookPen :size="16" :stroke-width="1.7" aria-hidden="true" /></span>
              <span class="activity-copy"><strong>写了一篇日记</strong></span>
            </div>
            <RouterLink v-else :to="entry.kind==='essay' ? {name:'essay',params:{id:entry.id}} : activity[entry.kind].path" class="activity-item">
              <span class="palette-icon" :class="activity[entry.kind].theme"><component :is="activity[entry.kind].icon" :size="16" :stroke-width="1.7" /></span>
              <span class="activity-copy"><strong>{{ entry.title }}</strong><small class="tabular-nums">{{ activity[entry.kind].type }}{{ entry.duration_sec ? ` · ${formatAccountDuration(entry.duration_sec)}` : '' }}</small></span>
              <time :datetime="entry.created_at">{{ relativeDate(entry.created_at) }}</time>
            </RouterLink>
          </template>
        </PagedFeed>
      </section>
    </div>
  </div>
</template>
