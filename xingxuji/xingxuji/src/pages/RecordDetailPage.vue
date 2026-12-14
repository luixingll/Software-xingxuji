<script setup>
import {warmBookSearch, warmOwnedMetadata} from '../repository/mediaMetadata.js'
import FilterBar from '../components/records/FilterBar.vue'
import FilterEmpty from '../components/records/FilterEmpty.vue'
import {useFilterStore,filterRange} from '../stores/useFilterStore.js'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { Activity, BookCheck, Bookmark, BookOpenText, CalendarDays, Check, Film, Flame, MapPinCheck, MapPinned, Plus, Route, Star, Timer } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import ChartPanel from '../components/LazyChartPanel.js'
import PageHeader from '../components/PageHeader.vue'
import RecordCard from '../components/records/RecordCard.vue'
import RecordEditor from '../components/records/RecordEditor.vue'
import RecordStatCard from '../components/records/RecordStatCard.vue'
import { recordKinds } from '../components/records/recordKinds.js'
import { RECORD_PAGE_SIZE, deleteEntry, listEntries, recordModuleOverview, readEntry, setArchived, subscribeEntries } from '../repository/index.ts'
import { localDate } from '../lib/dates.js'
import { recordStatuses } from '../lib/wanxiang.js'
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
const selectionFilter=computed(()=>useFilterStore(kind.value).state)
const state=computed(()=>selectionFilter.value.status)
const archive=computed(()=>selectionFilter.value.archived?'archived':'active')
const moduleRoute=computed(()=>({name:'record-detail',params:{kind:kind.value}}))
const page = ref(1)
const today = ref(localDate())
const period=computed(()=>selectionFilter.value.range)
const range=computed(()=>({...filterRange(selectionFilter.value,today.value),categoryId:selectionFilter.value.categoryId}))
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
const summary = ref(null)
const statusMetrics = computed(() => Object.entries(statuses.value ?? {}).map(([key,label])=>({
  key,label,value:summary.value?.counts?.[key] ?? 0,
  icon:statusIcons[kind.value][key][0],unit:kind.value==='book'?'本':kind.value==='movie'?'部':'次',
})))
let listVersion = 0
let stopSubscription

let stopClock
const monthly = computed(() => ['year','all'].includes(period.value))
function chooseStatus(status) {
  page.value = 1
  selectionFilter.value.status=status||null
}

watch(kind, () => {
  page.value = 1
  editing.value = null
  deleting.value = null
  deleteDialog.value?.close()
  mutationError.value = ''
  announcement.value = ''
  rows.value = []
  total.value = 0
}, { flush: 'sync' })

const listFilters = computed(() => ({kind:kind.value,archive:archive.value,status:state.value,...range.value}))
const loadNext = number => listEntries({...listFilters.value,page:number})

async function loadRows({ background = false } = {}) {
  const version = ++listVersion
  if (!definition.value) return
  if (!background) loading.value = true
  pageError.value = ''
  try {
    if (detailId.value) {
      const validId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(detailId.value)
      const row = validId ? await readEntry(detailId.value, kind.value) : null
      if (version === listVersion) rows.value = row ? [row] : []
      return
    }
    const filters = listFilters.value
    const [result, metrics] = await Promise.all([
      listEntries({...filters,page:page.value}),
      recordModuleOverview(filters.kind, filters, monthly.value, filters.archive==='archived'),
    ])
    if (version !== listVersion) return
    total.value = result.total
    if (page.value > lastPage.value) {
      page.value = lastPage.value
      return
    }
    summary.value = metrics
    rows.value = result.rows
  } catch (cause) {
    if (version === listVersion) {
      rows.value = []
      summary.value = null
      pageError.value = cause.message || '无法加载记录，请重试。'
    }
  } finally {
    if (version === listVersion) loading.value = false
  }
}

watch(kind,value=>{
  if(value==='book')warmBookSearch()
  warmOwnedMetadata(value)
},{immediate:true})
watch([state,archive,range], () => { page.value=1 }, {flush:'sync'})
watch([kind, detailId, archive, state, range, page], () => loadRows(), { immediate: true })
onMounted(() => {
  stopClock=startTaskClock(() => { today.value=localDate() })
  stopSubscription = subscribeEntries(() => {
    warmOwnedMetadata(kind.value)
    void loadRows({ background: true })
  })
})
onUnmounted(() => { stopSubscription?.(); stopClock?.() })

function openEditor(entry = null) {
  mutationError.value = ''
  announcement.value = ''
  editing.value = { entry }
}

function saved(row) {
  editing.value = null
  const { dateFrom: start, dateTo: end } = range.value
  announcement.value = !detailId.value && ((start && row.record_date < start) || (end && row.record_date > end))
    ? '记录已保存。调整日期范围即可查看。'
    : '记录已保存。'
  if (row.photoCleanupPending) announcement.value += '照片清理将在联网后重试。'
  if (row.metadataNotice) announcement.value += row.metadataNotice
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
  const saved = await changeRecord(
    () => setArchived(entry.id, archiveEntry, entry.updated_at),
    archiveEntry ? '记录已归档。' : '记录已恢复。',
  )
  if (saved) await loadRows({ background: true })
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
  const removed = await changeRecord(() => deleteEntry(entry.id), '记录已删除。')
  if (removed && !detailId.value) await loadRows({ background: true })
  if (removed && deleting.value?.id === entry.id) {
    cancelDelete()
    if (detailId.value) router.replace(moduleRoute.value)
  }
}
</script>

<template>
  <section v-if="definition" class="compact-page" :class="['record-theme', `record-theme-${kind}`, {'compact-detail':detailId}]" :aria-label="definition.name">
    <PageHeader v-if="!detailId" compact :title="definition.name" :tag="definition.label" :mark="definition.icon">
      <template #actions>
        <button type="button" class="btn btn-primary" :aria-label="`添加${definition.label}记录`" @click="openEditor()">
          <Plus :size="15" aria-hidden="true" /> 添加
        </button>
      </template>
    </PageHeader>

    <FilterBar v-if="!detailId" :module="kind"/>

    <RecordStatCard v-if="!detailId && !loading && !pageError && statuses && summary" :items="statusMetrics" :variant="kind==='book'?'rows':'two'"
      interactive :active="state" @select="chooseStatus(state===$event?'':$event)" />
    <template v-else-if="!detailId && !loading && !pageError && kind==='exercise' && summary">
      <RecordStatCard :items="exerciseMetrics" variant="grid" />
      <details v-if="summary.count" class="panel exercise-trend">
        <summary>趋势</summary>
        <ChartPanel type="bar" :labels="summary.buckets.map(bucket=>bucket.label)" :seconds="summary.buckets.map(bucket=>bucket.seconds)" />
      </details>
    </template>

    <section class="history min-w-0" :aria-labelledby="detailId ? undefined : 'record-history-title'" :aria-busy="loading">
      <header v-if="!detailId" class="history-heading">
        <h2 id="record-history-title">{{ statuses?.[state] || (kind==='book'?'书目':`${definition.label}记录`) }}</h2>
        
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
        <p v-if="detailId">找不到这条记录。</p><FilterEmpty v-else :module="kind"/>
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
