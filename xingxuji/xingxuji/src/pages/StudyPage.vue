<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import {
  Archive, CircleCheck, Clock3, Maximize2, RotateCcw, Search, Timer,
} from 'lucide-vue-next'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import ChartPanel from '../components/LazyChartPanel.js'
import DatePickerWithCalendar from '../components/DatePickerWithCalendar.vue'
import ReminderSettings from '../components/study/ReminderSettings.vue'
import StudyTimerPanel from '../components/study/StudyTimerPanel.vue'
import StudyTaskGroups from '../components/tasks/StudyTaskGroups.vue'
import { useFeedback } from '../components/study/useFeedback.js'
import { useStudyTimer } from '../components/study/useStudyTimer.js'
import { focusStatistics, listFocusGroups, saveEntry, setArchived, subscribeEntries } from '../repository/index.ts'
import { RECORD_TIME_ZONE, recentRecordRange } from '../lib/dates.js'
import { formatAccountDuration } from '../repository/index.ts'

defineOptions({ name: 'StudyPage' })

const focusPeriods = [
  { key: 'today', label: '今日' },
  { key: 'week', label: '本周' },
  { key: 'month', label: '本月' },
  { key: 'all', label: '累计' },
]

const timerPanel = ref(null)
const reminderSettings = ref(null)
const stats = ref(null)
const statsError = ref('')
const historyError = ref('')
const history = ref([])
const historyCount = ref(0)
const loadingHistory = ref(false)
const historyChanges = reactive(new Set())
const filters = reactive({ search: '', ...recentRecordRange(), archive: 'active' })
const applied = reactive({ search: '', dateFrom: filters.dateFrom, dateTo: filters.dateTo })
const chartLabels = computed(() => stats.value?.weekTrend.map(({ date }) => date.slice(5).replace('-', '/')) ?? [])
const chartSeconds = computed(() => stats.value?.weekTrend.map(({ durationSec }) => durationSec) ?? [])
const sessionClock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: RECORD_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

let statsRequest = 0
let historyRequest = 0
let unsubscribe
let historySearchTimer
const loadHistoryPage = number => listFocusGroups({ archive: filters.archive, page: number, ...applied })

async function loadStats() {
  const request = ++statsRequest
  try {
    const result = await focusStatistics()
    if (request === statsRequest) {
      stats.value = result
      statsError.value = ''
    }
  } catch (error) {
    if (request === statsRequest) statsError.value = error.message
  }
}

async function loadHistory() {
  const request = ++historyRequest
  loadingHistory.value = true
  try {
    const result = await loadHistoryPage(1)
    if (request !== historyRequest) return
    historyCount.value = result.total
    history.value = result.rows
    historyError.value = ''
  } catch (error) {
    if (request === historyRequest) {
      history.value = []
      historyCount.value = 0
      historyError.value = error.message
    }
  } finally {
    if (request === historyRequest) loadingHistory.value = false
  }
}

function applyHistoryFilters() {
  if (filters.dateFrom && filters.dateTo && filters.dateFrom > filters.dateTo) {
    historyError.value = '结束日期须晚于或等于起始日期。'
    return
  }
  Object.assign(applied, {
    search: filters.search.trim(),
    dateFrom: filters.dateFrom || null,
    dateTo: filters.dateTo || null,
  })
  void loadHistory()
}

function changeHistoryArchive() {
  void loadHistory()
}

function showAllHistoryDates() {
  filters.dateFrom = ''
  filters.dateTo = ''
  applyHistoryFilters()
}

async function moveHistory(id, isArchived) {
  historyChanges.add(id)
  try {
    await setArchived(id, !isArchived)
  } catch (error) {
    historyError.value = error.message
  } finally {
    historyChanges.delete(id)
  }
}

const feedback = useFeedback()
const timer = useStudyTimer()
const { notice: completionNotice, pendingFocus, savingFocus, persistFocus } = timer

function refresh(event) {
  const kind = event?.detail?.kind ?? event?.kind
  if (event?.type === 'visibilitychange' && document.hidden) return
  if (!kind || kind === 'focus') {
    loadStats()
    loadHistory()
  }
}

function startTask(task) {
  if (!timerPanel.value?.focusTask(task)) completionNotice.value = '请先结束当前计时，再开始新的任务。'
}

function connectUpdates() {
  if (unsubscribe) return
  refresh()
  unsubscribe = subscribeEntries(refresh)
}

function disconnectUpdates() {
  unsubscribe?.()
  unsubscribe = undefined
}

watch(() => filters.search, () => {
  clearTimeout(historySearchTimer)
  historySearchTimer = setTimeout(applyHistoryFilters, 300)
})
onUnmounted(() => clearTimeout(historySearchTimer))
onMounted(connectUpdates)
onUnmounted(disconnectUpdates)
</script>

<template>
  <div class="study-page">
    <header class="page-heading module-heading">
      <div>
        <p class="section-name"><Timer :size="15" /> 自习室</p>
        <h1>时光小屋</h1>
        <p class="muted">开启专注，安排待办任务，回看投入的时间。</p>
      </div>
      <button class="btn btn-quiet" type="button" @click="timerPanel?.openPure()">
        <Maximize2 :size="16" /> 纯净专注
      </button>
    </header>

    <section class="study-grid">
      <StudyTimerPanel ref="timerPanel" :timer="timer" :notice="completionNotice" @open-feedback="reminderSettings?.open()">
        <template #footer>
          <div v-if="pendingFocus.length" class="retry-list">
            <button v-for="record in pendingFocus" :key="record.id" class="btn btn-quiet" type="button"
              :disabled="savingFocus.has(record.id)" @click="persistFocus(record)">
              {{ savingFocus.has(record.id) ? '正在保存' : '重试保存' }} · {{ record.title }}
            </button>
          </div>
        </template>
      </StudyTimerPanel>
      <ReminderSettings ref="reminderSettings" :feedback="feedback" />

      <StudyTaskGroups @start="startTask" />
    </section>

    <section class="panel stats-panel" aria-labelledby="stats-title">
      <header class="card-heading">
        <h2 id="stats-title">专注统计</h2>
        <Clock3 :size="19" class="muted" />
      </header>
      <p v-if="statsError" class="status-error" role="alert">{{ statsError }}</p>
      <dl v-if="stats" class="focus-stats-grid tabular-nums">
        <div v-for="{ key, label } in focusPeriods" :key="key" class="focus-stat">
          <dt class="muted">{{ label }}</dt>
          <dd>{{ formatAccountDuration(stats.periods[key].totalSec) }}</dd>
        </div>
      </dl>
    </section>

    <section v-if="stats" class="panel stats-panel" aria-labelledby="trend-title">
      <header class="card-heading">
        <div><h2 id="trend-title">专注趋势</h2><p class="muted">最近 7 天的专注时长</p></div>
      </header>
      <ChartPanel :labels="chartLabels" :seconds="chartSeconds" type="bar" />
    </section>

    <section class="panel history-panel" aria-labelledby="history-title">
      <header class="card-heading">
        <div><h2 id="history-title">专注记录</h2><p class="muted">按任务名称和科目汇总所选日期的专注时长</p></div>
        <label class="archive-select"><Archive :size="15" />
          <select v-model="filters.archive" class="field" aria-label="专注记录归档状态" @change="changeHistoryArchive">
            <option value="active">当前记录</option><option value="archived">已归档</option>
          </select>
        </label>
      </header>
      <form class="history-filters" @submit.prevent="applyHistoryFilters">
        <label>搜索<input v-model="filters.search" class="field" maxlength="100" placeholder="任务、科目或备注" /></label>
        <DatePickerWithCalendar v-model="filters.dateFrom" label="起始日期" />
        <DatePickerWithCalendar v-model="filters.dateTo" label="结束日期" />
        <div class="history-filter-actions">
          <button class="btn btn-primary" type="submit"><Search :size="16" /> 查询</button>
          <button class="btn btn-quiet" type="button" @click="showAllHistoryDates">全部日期</button>
        </div>
      </form>
      <LoadState v-if="historyError" state="error" :message="historyError" @retry="loadHistory" />
      <LoadState v-else-if="loadingHistory && !history.length" state="loading" />
      <p v-else-if="!history.length" class="empty-state">暂无符合条件的专注记录</p>
      <PagedFeed v-else tag="ul" row-tag="li" list-class="history-list" row-class="history-row"
        :first="history" :total="historyCount" :load-page="loadHistoryPage" :estimate="140">
        <template #default="{ row: group }">
          <header class="history-group-heading">
            <span class="history-icon"><CircleCheck :size="17" /></span>
            <div class="history-name">
              <strong>{{ group.title }}</strong>
              <div v-if="group.tags.length" class="history-tags">
                <span v-for="tag in group.tags" :key="tag" class="tag">{{ tag }}</span>
              </div>
            </div>
            <div class="history-summary tabular-nums">
              <strong>{{ formatAccountDuration(group.duration_sec) }}</strong>
              <small class="muted">最近 {{ group.record_date }}</small>
            </div>
          </header>
          <ol v-if="group.sessions.some(session => session.notes.trim())" class="history-notes">
            <li v-for="session in group.sessions.filter(session => session.notes.trim())" :key="session.id">
              <time class="tabular-nums" :datetime="session.record_date">{{ session.record_date }}</time>
              <span>{{ session.notes }}</span>
            </li>
          </ol>
          <details class="history-sessions">
            <summary>管理原记录（{{ group.sessions.length }} 条）</summary>
            <ul>
              <li v-for="session in group.sessions" :key="session.id">
                <time class="tabular-nums" :datetime="session.created_at">{{ session.record_date }} · {{ sessionClock.format(new Date(session.created_at)) }}</time>
                <button class="icon-action" type="button" :disabled="loadingHistory || historyChanges.has(session.id)"
                  :title="group.is_archived ? '恢复专注记录' : '归档专注记录'" :aria-label="group.is_archived ? '恢复专注记录' : '归档专注记录'"
                  @click="moveHistory(session.id, group.is_archived)"><RotateCcw v-if="group.is_archived" :size="16" /><Archive v-else :size="16" /></button>
              </li>
            </ul>
          </details>
        </template>
      </PagedFeed>
    </section>
  </div>
</template>

<style scoped>
.study-page { display: grid; gap: 24px; }
.module-heading, .card-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.module-heading { align-items: flex-end; margin: 0; }
.module-heading h1 { margin: 0 0 8px; }
.module-heading p, .card-heading p { margin: 0; }
.section-name { display: flex; align-items: center; gap: 6px; color: var(--accent); font-weight: 650; font-size: .8rem; margin-bottom: 8px !important; }
.study-grid { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr); gap: 20px; align-items: start; }
.card-heading h2 { margin: 0 0 4px; font-size: 1.15rem; font-weight: 700; }
.card-heading p { font-size: .875rem; }
label { min-width: 0; display: grid; gap: 4px; font-size: .8rem; font-weight: 650; }
label .field { min-width: 0; width: 100%; font-weight: 400; }

.retry-list { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
:deep(.history-list) { list-style: none; padding: 0; margin: 0; }
.history-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.icon-action { color: var(--muted); background: transparent; display: grid; place-items: center; cursor: pointer; flex: 0 0 auto; border: 0; border-radius: 6px; width: 44px; height: 44px; padding: 0; }
.icon-action:hover:not(:disabled) { color: var(--accent); background: var(--accent-soft); }

.stats-panel, .history-panel { padding: clamp(18px, 2.45vw, 28px); min-width: 0; }
.focus-stats-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 12px 0 0;
}
.focus-stat {
  display: grid;
  gap: 4px;
  padding: clamp(10px, 2vw, 16px);
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-alt);
}
.focus-stat dt { font-size: .85rem; }
.focus-stat dd {
  margin: 0;
  font-size: clamp(1.125rem, 2.4vw, 1.5rem);
  font-weight: 650;
  overflow-wrap: anywhere;
}
.history-filters { display: grid; grid-template-columns: minmax(0, 1.4fr) repeat(2, minmax(0, 1fr)) auto; align-items: end; gap: 12px; margin: 20px 0 12px; }
.history-filter-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.archive-select { display: flex; align-items: center; gap: 8px; color: var(--muted); }
:deep(.history-row) { display: grid; gap: 8px; border-bottom: 1px solid var(--line); padding: 12px 0; font-size: .875rem; }
.history-group-heading { display: flex; align-items: flex-start; gap: 8px; }
.history-icon { display: grid; flex: 0 0 auto; place-items: center; border-radius: 9px; width: 34px; height: 34px; background: var(--accent-soft); color: var(--accent); }
.history-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.history-summary { display: grid; flex: 0 0 auto; text-align: right; }
.history-notes, .history-sessions ul { padding: 0; margin: 0; list-style: none; }
.history-notes { display: grid; gap: 4px; color: var(--muted); }
.history-notes li { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; font-size: .8rem; }
.history-notes li span { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.history-sessions { color: var(--muted); font-size: .8rem; }
.history-sessions summary { cursor: pointer; width: fit-content; padding-block: 8px; }
.history-sessions li { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.pager { display: flex; gap: 8px; justify-content: space-between; align-items: center; margin-top: 16px; font-size: .8rem; }
.pager div { display: flex; gap: 6px; }
@media (max-width: 1150px) and (min-width: 961px) {
  .study-grid { grid-template-columns: minmax(0, 1.36fr) minmax(0, 1fr); }
}
@media (max-width: 960px) {
  .study-grid { grid-template-columns: 1fr; }
}
@media (max-width: 620px) {
  .module-heading { align-items: flex-start; }
  .module-heading .btn { white-space: nowrap; }
  .history-filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .history-filters label:first-child, .history-filter-actions { grid-column: 1 / -1; }
}
</style>
