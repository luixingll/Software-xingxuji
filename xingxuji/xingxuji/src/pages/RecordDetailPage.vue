<script setup>
import { optimisticUpdate } from '../lib/optimisticUpdate.js'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { Activity, BookCheck, Bookmark, BookOpenText, CalendarDays, Check, Film, Flame, MapPinCheck, MapPinned, Plus, Route, Star, Timer } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import ChartPanel from '../components/LazyChartPanel.js'
import RecordDateFilter from '../components/records/RecordDateFilter.vue'
import PageHeader from '../components/PageHeader.vue'
import RecordCard from '../components/records/RecordCard.vue'
import RecordEditor from '../components/records/RecordEditor.vue'
import RecordStatusIcon from '../components/records/RecordStatusIcon.vue'
import { recordKinds, recordSectionTitle } from '../components/records/recordKinds.js'
import { RECORD_PAGE_SIZE, deleteEntry, listEntries, recordModuleOverview, readEntry, setArchived, subscribeEntries } from '../repository/index.ts'
import { localDate } from '../lib/dates.js'
import { recordStatuses, wanxiangRange } from '../lib/wanxiang.js'
import { startTaskClock } from '../lib/taskClock.js'
import { formatDuration } from '../utils/format.js'

const route = useRoute()
const router = useRouter()
const kind = computed(() => route.params.kind)
const statusIcons = {
  book: { reading:[BookOpenText],finished:[BookCheck],onhold:[Bookmark] },
  movie: { watched:[Film,Check],wishlist:[Film,Star] },
  trip: { visited:[MapPinCheck],planned:[MapPinned,CalendarDays] },
}
const exerciseMetrics = computed(() => [
  { label:'运动次数',value:`${summary.value?.count ?? 0} 次`,icon:Activity },
  { label:'总时长',value:formatDuration(summary.value?.durationSec ?? 0).text,icon:Timer },
  { label:'总热量',value:`${summary.value?.calories ?? 0} 千卡`,icon:Flame },
  { label:'总距离',value:`${summary.value?.distance ?? 0} 公里`,icon:Route },
])
const detailId = computed(() => route.params.id)
const definition = computed(() => recordKinds[kind.value])
const statuses = computed(() => recordStatuses[kind.value])
const state = computed(() => Object.hasOwn(statuses.value ?? {}, route.query.status) ? route.query.status : '')
const moduleRoute = computed(() => ({ name: 'record-detail', params: { kind: kind.value }, query: state.value ? { status:state.value } : {} }))
const archive = ref('active')
const page = ref(1)
const today = ref(localDate())
const period = ref('month')
const month = ref('')
const range = computed(() => wanxiangRange(period.value,month.value,today.value))
const showingList = computed(() => detailId.value || !statuses.value || state.value)
const rows = shallowRef([])
const total = ref(0)
const lastPage = computed(() => Math.max(1, Math.ceil(total.value / RECORD_PAGE_SIZE)))
const loading = ref(false)
const pageError = ref('')
const mutationError = ref('')
const announcement = ref('')
const editing = ref(null)
const deleting = ref(null)
const deleteDialog = ref()
const mutating = ref(false)
const summaryLoading = ref(false)
const summaryError = ref('')
const summary = ref(null)
let listVersion = 0
let summaryVersion = 0
let stopSubscription

let stopClock
const monthly = computed(() => ['year','all'].includes(period.value))
function chooseStatus(status) {
  page.value = 1
  return router.push({ name:'record-detail', params:{kind:kind.value}, query:status?{status}:{} })
}

watch(kind, () => {
  archive.value = 'active'
  period.value = 'month'
  month.value = ''
  page.value = 1
  editing.value = null
  deleting.value = null
  deleteDialog.value?.close()
  mutationError.value = ''
  announcement.value = ''
  rows.value = []
  total.value = 0
}, { flush: 'sync' })

const loadNext = number => listEntries({kind:kind.value,archive:archive.value,status:state.value,page:number,...range.value})

async function loadRows({ background = false } = {}) {
  const version = ++listVersion
  if (!definition.value || !showingList.value) return
  if (!background) loading.value = true
  pageError.value = ''
  try {
    if (detailId.value) {
      const validId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(detailId.value)
      const row = validId ? await readEntry(detailId.value, kind.value) : null
      if (version === listVersion) rows.value = row ? [row] : []
      return
    }
    const result = await listEntries({
      kind: kind.value,
      archive: archive.value,
      status: state.value,
      page: page.value,
      ...range.value,
    })
    if (version !== listVersion) return
    total.value = result.total
    if (page.value > lastPage.value) {
      page.value = lastPage.value
      return
    }
    rows.value = result.rows
  } catch (cause) {
    if (version === listVersion) {
      rows.value = []
      pageError.value = cause.message || '无法加载记录，请重试。'
    }
  } finally {
    if (version === listVersion) loading.value = false
  }
}

async function loadSummary({ background = false } = {}) {
  const version = ++summaryVersion
  summaryError.value = ''
  if (!background) summary.value = null
  if (detailId.value || (!statuses.value && kind.value !== 'exercise')) return
  if (!background) summaryLoading.value = true
  try {
    const result = await recordModuleOverview(kind.value,range.value,monthly.value,archive.value==='archived')
    if (version === summaryVersion) summary.value = result
  } catch (cause) {
    if (version === summaryVersion) summaryError.value = cause.message || '统计暂时无法加载。'
  } finally {
    if (version === summaryVersion) summaryLoading.value = false
  }
}

watch([state,archive,range], () => { page.value=1 }, {flush:'sync'})
watch([kind, detailId, archive, state, range, page], () => loadRows(), { immediate: true })
watch([kind, detailId, archive, range, monthly], () => loadSummary(), { immediate: true })
onMounted(() => {
  stopClock=startTaskClock(() => { today.value=localDate() })
  stopSubscription = subscribeEntries(() => {
    void loadRows({ background: true })
    void loadSummary({ background: true })
  })
})
onUnmounted(() => { stopSubscription?.(); stopClock?.() })

function openEditor(entry = null) {
  mutationError.value = ''
  announcement.value = ''
  editing.value = { entry }
}

function saved(row) {
  if (!editing.value?.entry) {
    if (archive.value === 'archived') archive.value = 'active'
    if (state.value && state.value!==row.status) void chooseStatus(row.status)
  }
  editing.value = null
  const { dateFrom: start, dateTo: end } = range.value
  announcement.value = !detailId.value && ((start && row.record_date < start) || (end && row.record_date > end))
    ? '记录已保存。调整日期范围即可查看。'
    : '记录已保存。'
  if (row.photoCleanupPending) announcement.value += '照片清理将在联网后重试。'
}

function openDetails(entry) {
  void router.push({ name: 'record-photo-detail', params: { kind: entry.kind, id: entry.id }, query: state.value ? {status:state.value} : {} })
}

async function changeRecord(operation, message) {
  if (mutating.value) return false
  mutating.value = true
  mutationError.value = ''
  announcement.value = ''
  const currentKind = kind.value
  try {
    const result = await operation()
    if (kind.value === currentKind) announcement.value = message + (result?.photoCleanupPending ? '照片清理将在联网后重试。' : '')
    return true
  } catch (cause) {
    if (kind.value === currentKind) mutationError.value = cause.message || '操作失败，请重试。'
    return false
  } finally {
    mutating.value = false
  }
}

async function toggleArchive(entry) {
  if (mutating.value) return
  const archiveEntry = !entry.is_archived
  const revert = optimisticUpdate(rows, rows.value.filter(row => row.id !== entry.id))
  const saved = await changeRecord(
    () => setArchived(entry.id, archiveEntry, entry.updated_at),
    archiveEntry ? '记录已归档。' : '记录已恢复。',
  )
  if (!saved) revert()
}

function confirmDelete(entry) {
  deleting.value = entry
  mutationError.value = ''
  deleteDialog.value.showModal()
}

function cancelDelete() {
  if (mutating.value) return
  deleteDialog.value.close()
  deleting.value = null
}

async function removeRecord() {
  const entry = deleting.value
  if (!entry) return
  const revert = optimisticUpdate(rows, rows.value.filter(row => row.id !== entry.id))
  const removed = await changeRecord(() => deleteEntry(entry.id), '记录已删除。')
  if (!removed) revert()
  if (removed && deleting.value?.id === entry.id) {
    cancelDelete()
    if (detailId.value) router.replace(moduleRoute.value)
  }
}
</script>

<template>
  <section v-if="definition" :class="['record-theme', `record-theme-${kind}`]" aria-labelledby="record-page-title">
    <PageHeader :title="recordSectionTitle(kind, definition.name)" title-id="record-page-title"
      :subtitle="detailId ? undefined : definition.description" show-back back-label="万象留痕" back-to="/wanxiang">
      <template v-if="detailId" #back-extra>
        <RouterLink :to="moduleRoute" class="btn btn-quiet">返回{{ definition.name }}</RouterLink>
      </template>
      <template v-else #actions>
        <button type="button" class="btn btn-primary" @click="openEditor()">
          <Plus :size="18" aria-hidden="true" /> 添加{{ definition.label }}记录
        </button>
      </template>
    </PageHeader>

    <div v-if="!detailId" class="grid gap-3 mb-4">
      <RecordDateFilter v-model:period="period" v-model:month="month" />
      <label class="flex items-center gap-2 muted text-sm">
        <span>归档状态</span>
        <select v-model="archive" class="field">
          <option value="active">未归档</option>
          <option value="archived">已归档</option>
        </select>
      </label>
    </div>

    <LoadState v-if="!detailId && summaryLoading" state="loading" />
    <LoadState v-else-if="!detailId && summaryError" state="error" :message="summaryError" @retry="loadSummary()" />
    <div v-else-if="!detailId && statuses" class="grid gap-2 mb-4">
      <button v-for="(label,key) in statuses" :key="key" type="button" class="panel record-stat-row p-4 min-h-11 text-left"
        :aria-pressed="state===key" :class="state===key?'ring-1 ring-[var(--accent)]':''" @click="chooseStatus(key)">
        <RecordStatusIcon :icon="statusIcons[kind][key][0]" :badge="statusIcons[kind][key][1]" />
        <span>{{ label }} <strong class="tabular-nums">{{ summary?.counts?.[key] ?? 0 }}{{ kind==='book'?'本':kind==='movie'?'部':'次' }}</strong></span>
      </button>
    </div>
    <section v-else-if="!detailId && kind==='exercise' && summary" class="record-summary panel">
      <h2>运动统计</h2>
      <dl class="summary-metrics tabular-nums">
        <div v-for="{label,value,icon} in exerciseMetrics" :key="label" class="record-stat-row">
          <dt><RecordStatusIcon :icon="icon" />{{ label }}</dt><dd>{{ value }}</dd>
        </div>
      </dl>
      <ChartPanel v-if="summary.count" type="bar" :labels="summary.buckets.map(bucket=>bucket.label)" :seconds="summary.buckets.map(bucket=>bucket.seconds)" />
      <p v-else class="muted">所选时间内暂无运动记录。</p>
    </section>

    <section v-if="showingList" class="history" :aria-labelledby="detailId ? 'record-page-title' : 'record-history-title'" :aria-busy="loading">
      <header v-if="!detailId" class="history-heading">
        <div>
          <h2 id="record-history-title">{{ statuses?.[state] || `${definition.label}记录` }}</h2>
          <p v-if="!loading && !pageError" class="muted">共 {{ total }} 条</p>
        </div>
      </header>
      <p v-if="announcement" class="record-announcement" role="status">{{ announcement }}</p>
      <p v-if="mutationError && !deleting" class="status-error" role="alert">{{ mutationError }}</p>
      <LoadState v-if="loading" state="loading" />
      <div v-else-if="pageError" class="empty-state panel">
        <p class="status-error" role="alert">{{ pageError }}</p>
        <button type="button" class="btn btn-quiet" @click="loadRows()">重新加载</button>
      </div>
      <div v-else-if="!rows.length" class="empty-state panel">
        <component :is="definition.icon" :size="26" aria-hidden="true" />
        <p>{{ detailId ? '找不到这条记录。' : archive === 'archived' ? '所选日期内没有归档记录' : `没有符合筛选条件的${definition.label}记录` }}</p>
      </div>
      <template v-else>
        <PagedFeed tag="ol" row-tag="li" list-class="record-feed"
          :row-class="kind === 'trip' && !detailId ? 'record-feed-row travel-feed-row' : 'record-feed-row'"
          :first="rows" :total="detailId ? rows.length : total" :load-page="loadNext">
          <template #default="{ row: entry }">
            <RecordCard v-memo="[entry.id, entry.updated_at, kind, mutating, detailId]" :entry="entry" :kind="kind" :busy="mutating" :detail="Boolean(detailId)"
              @view="openDetails(entry)" @edit="openEditor(entry)" @archive="toggleArchive(entry)" @delete="confirmDelete(entry)" />
          </template>
        </PagedFeed>
      </template>
    </section>

    <RecordEditor v-if="editing" :key="editing.entry?.id ?? kind" :kind="kind" :entry="editing.entry"
      :initial-status="state" @close="editing = null" @saved="saved" />
    <dialog ref="deleteDialog" class="delete-dialog panel" aria-labelledby="delete-record-title" @cancel.prevent="cancelDelete">
      <h2 id="delete-record-title">删除记录</h2>
      <p>「{{ deleting?.title }}」将进入回收站，30 天内可恢复。到期后会清理关联图片。</p>
      <p v-if="deleting && mutationError" class="status-error" role="alert">{{ mutationError }}</p>
      <div class="delete-dialog-actions">
        <button type="button" class="btn btn-quiet" autofocus :disabled="mutating" @click="cancelDelete">取消</button>
        <button type="button" class="btn btn-danger" :disabled="mutating" @click="removeRecord">{{ mutating ? '正在删除…' : '确认删除' }}</button>
      </div>
    </dialog>
  </section>
  <section v-else class="empty-state panel">
    <h1>找不到该记录类别</h1>
    <RouterLink to="/wanxiang" class="btn btn-primary">返回万象留痕</RouterLink>
  </section>
</template>

<style scoped>
.history-heading, .summary-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}
.record-summary { padding: clamp(1rem, 3vw, 1.5rem); margin-bottom: 1.45rem; }
.record-summary h2, .history-heading h2, .delete-dialog h2 {
  margin: 0;
  font-family: var(--serif);
  font-weight: 650;
  font-size: 1.25rem;
}
.record-summary h2 { font-size: 1.08rem; }
.book-summary { display: flex; align-items: center; gap: 0.85rem; }
.book-summary p { margin: 0.15rem 0 0; font-size: 0.85rem; }
.book-summary strong { font-size: 1.2rem; color: var(--accent); }
.summary-mark {
  display: grid;
  flex: 0 0 3rem;
  aspect-ratio: 1;
  place-items: center;
  border-radius: 0.8rem;
  background: var(--accent-soft);
  color: var(--accent);
}
.summary-retry { margin-left: auto; }
.summary-header { align-items: center; }
.summary-error { display: flex; align-items: center; gap: 0.65rem; }
.summary-metrics {
  display: grid;
  gap: 0.65rem;
  margin: 0.8rem 0;
}
.record-stat-row { display: flex; width: 100%; align-items: center; gap: .65rem; }
.record-stat-row :deep(.record-status-icon) { flex: 0 0 2.5rem; }
.summary-metrics > div {
  border-radius: 0.65rem;
  padding: 0.65rem 0.8rem;
  background: var(--surface-alt);
}
.summary-metrics dt { display: flex; align-items: center; gap: .65rem; color: var(--muted); font-size: 0.82rem; }
.summary-metrics dd { margin: 0; font-size: 1.02rem; font-weight: 650; overflow-wrap: anywhere; }
.record-chart { max-width: 100%; min-width: 0; }
.history { display: grid; gap: 0.8rem; }
.history-heading p { margin: 0.18rem 0 0; font-size: 0.8rem; }
.record-announcement { margin: 0; color: var(--positive); font-size: 0.86rem; }
.record-filters { display: flex; flex-wrap: wrap; gap: 0.45rem; }
.record-range, .range-actions { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0.55rem; }
.record-range label { display: grid; gap: 0.25rem; color: var(--muted); font-size: 0.8rem; }
.record-range input { min-height: 38px; }
.record-pagination { display: flex; justify-content: center; align-items: center; gap: 0.55rem; font-size: 0.85rem; }
.record-pagination .btn { gap: 0.16rem; }
.delete-dialog {
  width: min(calc(100% - 1.5rem), 26rem);
  max-width: none;
  margin: auto;
  padding: 1.25rem;
  color: var(--text);
}
.delete-dialog::backdrop { background: rgb(18 22 34 / 55%); }
.delete-dialog p { margin: 0.75rem 0; overflow-wrap: anywhere; }
.delete-dialog-actions { display: flex; justify-content: flex-end; gap: 0.5rem; }
@media (max-width: 450px) {
  .summary-metrics > div { padding: 0.55rem; }
  .summary-metrics dd { font-size: 0.92rem; }
}
</style>
