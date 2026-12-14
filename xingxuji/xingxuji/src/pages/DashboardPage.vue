<script setup>
import { privacyActivity } from '../repository/privacyActivity.js'
import { privacy, protectedKind } from '../lib/privacy.js'
import { Sparkles } from 'lucide-vue-next'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import { ArrowUpRight, BookOpen, CalendarDays, Check, Clock3, Feather, Film, Footprints, Hourglass, MapPin, NotebookPen, Timer, UsersRound } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import ChartPanel from '../components/LazyChartPanel.js'
import HomeGreeting from '../components/profile/HomeGreeting.vue'
import { activeArchiveId, cloudUser, dashboardActivity, dashboardSummary, subscribeEntries } from '../repository/index.ts'
import { readDashboardSnapshot, writeDashboardSnapshot } from '../lib/dashboardCache.js'
import { invalidatePages } from '../lib/pageCache.js'
import { localDate, RECORD_TIME_ZONE } from '../lib/dates'
import { birthdayDismissalKey, matchesBirthday } from '../lib/profile.js'
import { accountProfile, formatAccountDuration, profileName } from '../repository/index.ts'
import { user } from '../repository/index.ts'
import { startTaskClock } from '../lib/taskClock.js'
import { isNativeApp } from '../utils/platform.ts'

const now = ref(new Date())
const summary = ref(null)
const signals = ref([])
const publicRows = rows => rows.filter(row => !protectedKind(row.kind))
function publicSummary(data) {
  if (!data) return null
  const recent = publicRows(data.recent)
  return { ...data, recent, recentTotal:data.recentTotal - (data.recent.length - recent.length) }
}
const trendExpanded = ref(false)
const activityExpanded = ref(false)
const error = ref('')
const pending = ref(true)
const cachedAt = ref(0)
const scope = computed(() => activeArchiveId.value ? JSON.stringify(['archive', activeArchiveId.value, cloudUser.value?.id ?? '']) :
  user.value?.id ? JSON.stringify(['account', user.value.id]) : '')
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
}).format(now.value).replace('星期',' · 周'))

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
  { path: '/wanxiang', name: '万象留痕', note: '阅读·运动·观影·旅行·情谊·随笔', icon: BookOpen, theme: 'oat' },
]
const [studyShortcut, habitsShortcut, recordsShortcut] = shortcuts
const activity = {
  focus: { icon: Timer, type: '专注', path: studyShortcut.path, theme: studyShortcut.theme },
  task: { icon: Clock3, type: '待办任务', path: studyShortcut.path, theme: studyShortcut.theme },
  habit: { icon: CalendarDays, type: '习惯', path: habitsShortcut.path, theme: habitsShortcut.theme },
  checkin: { icon: Check, type: '习惯打卡', path: habitsShortcut.path, theme: habitsShortcut.theme },
  countdown: { icon: Hourglass, type: '重要日', path: habitsShortcut.path, theme: habitsShortcut.theme },
  book: { icon: BookOpen, type: '阅读', path: '/wanxiang/book', theme: recordsShortcut.theme },
  exercise: { icon: Footprints, type: '运动', path: '/wanxiang/exercise', theme: recordsShortcut.theme },
  movie: { icon: Film, type: '观影', path: '/wanxiang/movie', theme: recordsShortcut.theme },
  trip: { icon: MapPin, type: '旅行', path: '/wanxiang/trip', theme: recordsShortcut.theme },
  social: { icon: UsersRound, type: '人间留味', path: '/wanxiang/social', theme: recordsShortcut.theme },
  essay: { icon: Feather, type: '随笔', path: '/wanxiang/essay', theme: recordsShortcut.theme },
}
function activityIcon(entry) {
  if (entry.kind === 'task' && ['done','completed'].includes(entry.status)) return Check
  return activity[entry.kind].icon
}
const metrics = computed(() => {
  const data = summary.value
  return [
    {
      name: '今日专注时长', value: Math.floor((data?.focus.periods.today.totalSec ?? 0)/60), suffix:'分', path:'/study',
    },
    { name: '今日打卡数量', value: data?.checkinCount, suffix:'次', path:'/habits' },
    { name: '今日留痕记录', value: data?.newRecords, suffix:'条', path:'/wanxiang' },
  ]
})
const labels = computed(() => summary.value?.focus.monthTrend.map(({ date }) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`) ?? [])
const series = computed(() => summary.value?.focus.monthTrend.map(({ durationSec }) => durationSec) ?? [])
const hasTrend = computed(() => series.value.some(seconds => seconds > 0))
const timeFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: RECORD_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function relativeDate(timestamp) {
  return timeFormat.format(new Date(timestamp))
}

async function loadNext(number) { return { rows: publicRows(await dashboardActivity(number)) } }
function retryLoad() { invalidatePages('home'); return load() }

function activityTarget(entry) {
  if (['book','movie','exercise','trip'].includes(entry.kind)) return { name:'record-photo-detail', params:{ kind:entry.kind, id:entry.id } }
  if (['social','essay'].includes(entry.kind)) return { name:entry.kind, params:{ id:entry.id } }
  if (entry.kind === 'task') return { name:'study', query:{ task:entry.id } }
  return activity[entry.kind].path
}

async function load() {
  if (document.hidden) return
  const version = ++loadVersion
  now.value = new Date()
  const owner = scope.value, day = today.value
  if (!owner) return
  error.value = ''
  if (!summary.value) pending.value = true
  try {
    const [data, presence] = await Promise.all([dashboardSummary(1), privacyActivity(day).catch(() => [])])
    const result = publicSummary(data)
    if (version !== loadVersion || scope.value !== owner || today.value !== day) return
    signals.value = presence
    summary.value = result
    cachedAt.value = 0
    writeDashboardSnapshot(owner, day, result)
  } catch {
    if (version === loadVersion) {
      cachedAt.value = summary.value?.fetchedAt || cachedAt.value
      error.value = summary.value ? '概览暂未更新。' : '暂时无法读取概览，请重试。'
    }
  } finally {
    if (version === loadVersion) pending.value = false
  }
}
watch([scope,today], ([owner,day]) => {
  loadVersion++
  const cached = readDashboardSnapshot(owner, day)
  signals.value = []
  summary.value = publicSummary(cached?.summary)
  cachedAt.value = cached?.savedAt ?? 0
  error.value = ''
  pending.value = !cached
}, { immediate:true, flush:'sync' })
watch([scope, () => privacy.value.diaryFeed, () => privacy.value.wishFeed], () => { signals.value = []; void load() })
watch(() => user.value?.id, readDismissal, { immediate: true })
onMounted(() => {
  stopClock = startTaskClock(() => { now.value = new Date(); void load() })
  unsubscribe = subscribeEntries(load, { visibility: false })
  window.addEventListener('storage', syncDismissal)
  window.addEventListener('online', retryLoad)
})
onBeforeUnmount(() => {
  loadVersion++
  stopClock?.()
  unsubscribe?.()
  window.removeEventListener('storage', syncDismissal)
  window.removeEventListener('online', retryLoad)
})
</script>

<template>
  <div class="dashboard">
    <div class="dashboard-lead">
    <HomeGreeting :name="profileName" :greeting="greeting" :date-text="dateText" :birthday="birthdayGreeting" @dismiss="dismissBirthday" />
    <section class="panel dashboard-metrics" aria-labelledby="overview-heading">
      <h2 id="overview-heading">今日概览</h2>
      <div class="overview-grid overview-strip">
        <RouterLink v-for="item in metrics" :key="item.name" class="overview-card" :to="item.path" :replace="isNativeApp()">
          <div class="metric-copy"><div class="metric-title">{{ item.name }}</div>
            <div class="metric-value">
              <strong :class="{ 'muted': item.value === 0 }">{{ summary ? item.value : '—' }}</strong>
              <span v-if="item.suffix">{{ item.suffix }}</span>
            </div>
          </div>
        </RouterLink>
      </div>
    </section>
    </div>
    <p v-if="birthdayNotice" class="muted" role="status">{{ birthdayNotice }}</p>

    <div v-if="error" class="dashboard-error">
      <p class="status-error" role="alert">{{ error }}<template v-if="cachedAt"> 显示今天 {{ timeFormat.format(cachedAt) }} 的数据。</template></p>
      <button type="button" class="btn btn-quiet" @click="retryLoad">重新加载</button>
    </div>
    <p v-else-if="cachedAt" class="muted" role="status">显示今天 {{ timeFormat.format(cachedAt) }} 的数据，正在更新…</p>

    <section class="dashboard-section" aria-labelledby="shortcuts-heading">
      <div class="section-title"><h2 id="shortcuts-heading">快捷入口</h2></div>
      <div class="dashboard-shortcuts panel">
        <RouterLink v-for="item in shortcuts" :key="item.name" class="shortcut-card" :to="item.path" :replace="isNativeApp()">
          <span class="palette-icon" :class="item.theme"><component :is="item.icon" :size="22" :stroke-width="1.55" /></span>
          <span class="shortcut-copy"><strong>{{ item.name }}</strong><small>{{ item.note }}</small></span>
          <ArrowUpRight :size="16" aria-hidden="true" class="shortcut-arrow" />
        </RouterLink>
      </div>
    </section>

    <div class="dashboard-insights">
      <section class="panel insight-panel" :class="{ 'trend-expanded':trendExpanded }" aria-labelledby="trend-heading">
        <div class="insight-heading"><h2 id="trend-heading"><button type="button" :aria-expanded="trendExpanded" @click="trendExpanded=!trendExpanded">本月专注趋势</button></h2>
          <span v-if="summary" class="tag tabular-nums">{{ formatAccountDuration(summary.focus.periods.month.totalSec) }}</span></div>
        <LoadState v-if="pending" state="loading" kind="chart" />
        <ChartPanel v-else-if="hasTrend" :labels="labels" :seconds="series" type="line" report />
        <p v-else-if="summary" class="muted">本月暂无专注记录。</p>
      </section>
      <section class="panel insight-panel flows" aria-labelledby="activity-heading">
        <div class="insight-heading"><h2 id="activity-heading">今日动态</h2></div>
        <LoadState v-if="pending" state="loading" />
        <div v-for="kind in signals" :key="kind" class="activity-item">
          <span class="palette-icon sage"><component :is="kind === 'diary' ? NotebookPen : Sparkles" :size="16" aria-hidden="true" /></span>
          <span class="activity-copy"><strong>{{ kind === 'diary' ? '写了一篇日记' : '许下了一个愿望' }}</strong></span>
        </div>
        <p v-if="!pending && summary && !signals.length && !summary.recent.length" class="activity-empty muted">今天还没有记录。 <RouterLink to="/wanxiang">去记录 ›</RouterLink></p>
        <PagedFeed v-else-if="summary" :key="activityExpanded" tag="ul" row-tag="li" list-class="activity-list" :estimate="56"
          :first="activityExpanded ? summary.recent : summary.recent.slice(0,4)" :total="activityExpanded ? summary.recentTotal : Math.min(4,summary.recentTotal)" :load-page="loadNext">
          <template #default="{ row: entry }">
            <RouterLink :to="activityTarget(entry)" class="activity-item">
              <span class="palette-icon" :class="[activity[entry.kind].theme,`record-theme-${entry.kind}`]"><component :is="activityIcon(entry)" :size="16" :stroke-width="1.7" aria-hidden="true" /></span>
              <span class="activity-copy"><strong>{{ entry.title }}</strong><small class="tabular-nums">{{ activity[entry.kind].type }}{{ entry.duration_sec ? ` · ${formatAccountDuration(entry.duration_sec)}` : '' }}</small></span>
              <time :datetime="entry.created_at">{{ relativeDate(entry.created_at) }}</time>
            </RouterLink>
          </template>
        </PagedFeed>
        <button v-if="summary?.recentTotal > 4" type="button" class="text-button activity-more" :aria-expanded="activityExpanded" @click="activityExpanded=!activityExpanded">
          {{ activityExpanded ? '收起' : '查看全部 ›' }}
        </button>
      </section>
    </div>
  </div>
</template>
