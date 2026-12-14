<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import {
  Archive, Trash2, CircleCheck, Clock3, Maximize2, RotateCcw, Search, Timer,
} from 'lucide-vue-next'
import CenteredDialog from '../components/CenteredDialog.vue'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'
import ChartPanel from '../components/LazyChartPanel.js'
import RecordDateFilter from '../components/records/RecordDateFilter.vue'
import ReminderSettings from '../components/study/ReminderSettings.vue'
import StudyTimerPanel from '../components/study/StudyTimerPanel.vue'
import StudyTaskGroups from '../components/tasks/StudyTaskGroups.vue'
import { useFeedback } from '../components/study/useFeedback.js'
import { useStudyTimer } from '../components/study/useStudyTimer.js'
import { deleteArchivedFocus, focusStatistics, listFocusGroups, saveEntry, setArchived, subscribeEntries } from '../repository/index.ts'
import { RECORD_TIME_ZONE } from '../lib/dates.js'
import { wanxiangRange } from '../lib/wanxiang.js'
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
const filters = reactive({ search: '', archive: 'active' })
const period = ref('month')
const month = ref('')
const range = computed(() => wanxiangRange(period.value,month.value))
const applied = reactive({ search: '', ...range.value })
const historyKey = computed(() => JSON.stringify([filters.archive,applied.search,applied.dateFrom,applied.dateTo]))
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
  clearTimeout(historySearchTimer)
  Object.assign(applied, {
    search: filters.search.trim(),
    ...range.value,
  })
  void loadHistory()
}

function changeHistoryArchive() {
  void loadHistory()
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

const removal = ref(null), deletionError = ref('')
async function removeSession() {
  const id = removal.value?.id
  if (!id || historyChanges.has(id)) return
  historyChanges.add(id)
  deletionError.value = ''
  try {
    await deleteArchivedFocus(id)
    removal.value = null
  } catch (error) { deletionError.value = error.message }
  finally { historyChanges.delete(id) }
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
watch(range,applyHistoryFilters)
onUnmounted(() => clearTimeout(historySearchTimer))
onMounted(connectUpdates)
onUnmounted(disconnectUpdates)
</script>

<template>
  <div class="study-page compact-page">
    <PageHeader compact title="时光小屋" :mark="Timer">
      <template #actions>
        <button class="btn btn-quiet" type="button" @click="timerPanel?.openPure()">
          <Maximize2 :size="16" /> 纯净专注
        </button>
      </template>
    </PageHeader>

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
        <div class="history-filter-actions">
          <button class="btn btn-primary" type="submit"><Search :size="16" /> 查询</button>
        </div>
        <RecordDateFilter v-model:period="period" v-model:month="month" class="history-period" />
      </form>
      <LoadState v-if="historyError" state="error" :message="historyError" @retry="loadHistory" />
      <LoadState v-else-if="loadingHistory && !history.length" state="loading" />
      <p v-else-if="!history.length" class="empty-state">暂无符合条件的专注记录</p>
      <div v-else class="history-viewport" tabindex="0" aria-label="专注记录列表">
      <PagedFeed tag="ul" row-tag="li" list-class="history-list" row-class="history-row"
        :first="history" :total="historyCount" :load-page="loadHistoryPage" :reset-key="historyKey" :estimate="140">
        <template #default="{ row: group }">
          <header class="history-group-heading">
            <span class="history-icon"><CircleCheck :size="17" /></span>
            <div class="history-name">
              <strong :title="group.title">{{ group.title }}</strong>
              <div v-if="group.tags.length" class="history-tags">
                <span v-for="tag in group.tags" :key="tag" class="tag">{{ tag }}</span>
              </div>
            </div>
            <div class="history-summary tabular-nums">
              <strong>{{ formatAccountDuration(group.duration_sec) }}</strong>
              <small class="muted">最近 {{ group.record_date }}</small>
            </div>
          </header>
          <details class="history-sessions" :key="JSON.stringify([group.title, group.tags, group.is_archived])">
            <summary>管理原记录（{{ group.sessions.length }} 条）</summary>
            <ul>
              <li v-for="session in group.sessions" :key="session.id">
                <div class="session-info">
                  <time class="tabular-nums" :datetime="session.created_at">{{ session.record_date }} · {{ sessionClock.format(new Date(session.created_at)) }}</time>
                  <p v-if="session.notes?.trim()">{{ session.notes }}</p>
                </div>
                <div class="flex gap-1">
                  <button class="icon-action" type="button" :disabled="loadingHistory || historyChanges.has(session.id)"
                  :title="group.is_archived ? '恢复专注记录' : '归档专注记录'" :aria-label="group.is_archived ? '恢复专注记录' : '归档专注记录'"
                  @click="moveHistory(session.id, group.is_archived)"><RotateCcw v-if="group.is_archived" :size="16" /><Archive v-else :size="16" /></button>
                  <button v-if="group.is_archived" type="button" class="icon-action status-error" title="删除专注记录" aria-label="删除专注记录"
                  :disabled="loadingHistory || historyChanges.has(session.id)" @click="deletionError=''; removal={...session,title:group.title}"><Trash2 :size="16" /></button>
                </div>
              </li>
            </ul>
          </details>
        </template>
      </PagedFeed>
      </div>
    </section>
    <CenteredDialog v-if="removal" title="删除这条专注记录？" :busy="historyChanges.has(removal.id)" @close="removal=null">
      <p class="break-all">{{ removal.title }} · {{ removal.record_date }} {{ sessionClock.format(new Date(removal.created_at)) }}</p>
      <p class="muted">仅删除这一次专注，30 天内可以从回收站恢复。</p>
      <p v-if="deletionError" role="alert" class="status-error">{{ deletionError }}</p>
      <div class="centered-dialog-actions">
        <button type="button" class="btn btn-quiet" :disabled="historyChanges.has(removal.id)" autofocus @click="removal=null">取消</button>
        <button type="button" class="btn btn-primary" :disabled="historyChanges.has(removal.id)" @click="removeSession">确认删除</button>
      </div>
    </CenteredDialog>
  </div>
</template>

<style scoped>
.study-page { gap:14px; }
.card-heading { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; }
.card-heading p { margin:0; }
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
.history-filters { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 12px; margin: 20px 0 12px; }
.history-filter-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.history-period { grid-column: 1 / -1; }
.history-period :deep(.record-filter-line) { display:flex; flex-wrap:wrap; gap:6px; }
.history-period :deep(.record-filter-line > .pill-row) { gap:4px; }
.history-period :deep(.record-filter-line > .year-month-trigger) { margin-inline-start:auto; }
@container (max-width:335px) {
  .history-period :deep(.record-filter-line > .pill-row .pill), .history-period :deep(.year-month-trigger) { padding-inline:6px; }
}
@container (max-width:287px) {
  .history-period :deep(.record-filter-line > .pill-row .pill), .history-period :deep(.year-month-trigger) { padding-inline:4px; }
  .history-period :deep(.year-month-trigger > svg:first-child) { display:none; }
}
.history-viewport { container-type:inline-size; height: clamp(15rem, 55dvh, 34rem); overflow-y: auto; overscroll-behavior-y: contain; }
.history-viewport :deep(.virtual-feed) { height: 100%; min-height: 0; }
.archive-select { flex:none; display: flex; align-items: center; gap: 8px; color: var(--muted); }
:deep(.history-row) { display: grid; gap: 8px; border-bottom: 1px solid var(--line); padding: 12px 0; font-size: .875rem; }
.history-group-heading { display: flex; align-items: flex-start; gap: 8px; }
.history-icon { display: grid; flex: 0 0 auto; place-items: center; border-radius: 9px; width: 34px; height: 34px; background: var(--accent-soft); color: var(--accent); }
.history-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
.history-summary { display: grid; flex: 0 0 auto; text-align: right; white-space:nowrap; }
.history-name strong { text-wrap:balance; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.history-tags .tag { max-width:100%; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
.history-sessions ul { padding:0; margin:0; list-style:none; }
.session-info { min-width:0; }
.session-info p { margin:.2rem 0 0; overflow-wrap:anywhere; white-space:pre-wrap; color:var(--text); }
.history-sessions { color: var(--muted); font-size: .8rem; }
.history-sessions summary { cursor: pointer; width: fit-content; padding-block: 8px; }
.history-sessions li { display:flex; align-items:center; justify-content:space-between; gap:8px; padding-block:3px; }
.history-sessions li + li { border-top:1px solid var(--line); }
.pager { display: flex; gap: 8px; justify-content: space-between; align-items: center; margin-top: 16px; font-size: .8rem; }
.pager div { display: flex; gap: 6px; }
@container (max-width:300px) {
  .history-group-heading { gap:6px; }
  .history-name strong { font-size:13px; }
  .history-icon { width:30px; height:30px; }
}
@container (max-width:246px) {
  .history-period :deep(.record-filter-line > .pill-row), .history-period :deep(.year-month-trigger) { width:100%; }
  .history-period :deep(.record-filter-line > .pill-row .pill) { flex:1; }
}
@media (max-width:380px) {
  .history-panel { padding:14px; }
  .history-panel .card-heading p { text-wrap:balance; }
  .archive-select { gap:4px; }
}
@media (max-width: 1150px) and (min-width: 961px) {
  .study-grid { grid-template-columns: minmax(0, 1.36fr) minmax(0, 1fr); }
}
@media (max-width: 960px) {
  .study-grid { grid-template-columns: 1fr; }
}
@media (max-width: 620px) {
  .study-page :deep(.compact-heading .btn) { white-space:nowrap; }
}
</style>
