<script setup>
import { optimisticUpdate } from '../lib/optimisticUpdate.js'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, List, NotebookPen, PencilLine, Search } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import DiaryCalendar from '../components/diary/DiaryCalendar.vue'
import DiaryCard from '../components/diary/DiaryCard.vue'
import DiaryEditor from '../components/diary/DiaryEditor.vue'
import PageHeader from '../components/PageHeader.vue'
import { subscribeEntries } from '../repository/index.ts'
import { localDate } from '../lib/dates.js'
import { DIARY_PAGE_SIZE } from '../lib/diary.js'
import { rememberedMonth, rememberMonth } from '../utils/chinadate.js'
import { deleteDiary, fetchDiaryDay, fetchDiaryOverview, readDiaryDraft, setDiaryArchived } from '../repository/index.ts'
import './diary.css'

const route = useRoute()
const router = useRouter()
const day = computed(() => typeof route.query.day === 'string' ? route.query.day : '')
const detail = ref(null)
const detailLoading = ref(false)
const detailError = ref('')
const today = ref(localDate())
const monthKey = 'xingxuji:calendar:diary'
const month = ref(rememberedMonth(monthKey,today.value))
const returnedMonth = ref('')
const view = ref('timeline')
const filter = ref('all')
const search = ref('')
const term = ref('')
const page = ref(1)
const archivePage = ref(1)
const archiveOpen = ref(false)
const data = ref(null)
const loading = ref(true)
const opening = ref(false)
const error = ref('')
const actionError = ref('')
const notice = ref('')
const editing = ref(null)
const deleting = ref(null)
const deleteDialog = ref()
const busy = ref(false)
const filters = { all: '全部', photos: '有照片', tags: '有标签' }
const stats = computed(() => data.value?.stats)
const appliedTerm = computed(() => view.value === 'timeline' ? term.value : '')
const formatter = new Intl.NumberFormat('zh-CN')
let queryVersion = 0
let editVersion = 0
let detailVersion = 0
let timer
let unsubscribe

async function loadNext(group, number) {
  const data = await fetchDiaryOverview({today:today.value,month:month.value,term:appliedTerm.value,
    filter:view.value==='timeline'?filter.value:'all', page:group==='active'?number:null,archivePage:group==='archived'?number:null})
  return data[group]
}

async function refresh(background = false) {
  today.value = localDate()
  const version = ++queryVersion
  if (!background) loading.value = true
  error.value = ''
  try {
    const report = await fetchDiaryOverview({ today: today.value, month: month.value, term: appliedTerm.value,
      filter: view.value === 'timeline' ? filter.value : 'all', page: view.value === 'timeline' ? page.value : null,
      archivePage: archiveOpen.value ? archivePage.value : null })
    if (version !== queryVersion) return
    const max = Math.max(1, Math.ceil(report.active.total / DIARY_PAGE_SIZE))
    const archiveMax = Math.max(1, Math.ceil(report.archived.total / DIARY_PAGE_SIZE))
    if (page.value > max || archivePage.value > archiveMax) {
      page.value = Math.min(page.value, max)
      archivePage.value = Math.min(archivePage.value, archiveMax)
      return refresh(background)
    }
    data.value = report
    returnedMonth.value = month.value
  } catch (cause) {
    if (version === queryVersion) error.value = cause.message || '暂时无法读取日记，请重试。'
  } finally {
    if (version === queryVersion) loading.value = false
  }
}

watch(search, value => {
  clearTimeout(timer)
  timer = setTimeout(() => {
    term.value = value.trim()
    page.value = 1
    archivePage.value = 1
  }, 300)
})
watch([view, month, term, filter, page, archiveOpen, archivePage], () => refresh(true))

async function refreshDetail() {
  const version = ++detailVersion
  if (!day.value) { detail.value = null; return }
  detailError.value = ''
  if (detail.value?.entry_date !== day.value) detailLoading.value = true
  try {
    const row = /^\d{4}-\d{2}-\d{2}$/.test(day.value) ? await fetchDiaryDay(day.value) : null
    if (version === detailVersion) detail.value = row
  } catch (cause) {
    if (version === detailVersion) detailError.value = cause.message || '暂时无法读取日记。'
  } finally {
    if (version === detailVersion) detailLoading.value = false
  }
}

function openDetail(day) { return router.push({ query:{ ...route.query, day } }) }

function refreshVisible() { return day.value ? refreshDetail() : refresh(true) }
watch(day, refreshDetail, { immediate:true })

onMounted(() => {
  void refresh()
  unsubscribe = subscribeEntries(refreshVisible)
})

onBeforeUnmount(() => {
  unsubscribe?.()
  queryVersion++
  editVersion++
  detailVersion++
  clearTimeout(timer)
})

function selectMonth(value) {
  today.value = localDate()
  month.value = value
  rememberMonth(monthKey,value)
}
function goToday() {
  today.value = localDate()
  month.value = today.value.slice(0,7)+'-01'
  rememberMonth(monthKey,null)
}

async function edit(day, calendar = null) {
  today.value = localDate()
  const version = ++editVersion
  opening.value = true
  notice.value = ''
  actionError.value = ''
  try {
    const entry = await fetchDiaryDay(day)
    if (version === editVersion) editing.value = { day, entry, calendar, remoteAvailable: true, key: version }
  } catch (cause) {
    if (version !== editVersion) return
    if (readDiaryDraft(day)) editing.value = { day, remoteAvailable: false, key: version }
    else actionError.value = cause.message || '暂时无法打开这一天的日记。'
  } finally {
    if (version === editVersion) opening.value = false
  }
}

function closeEditor(result) {
  editing.value = null
  if (!result.saved) notice.value = '草稿已留在本机。'
  void refreshVisible()
}

function applyFilter(value) {
  filter.value = value
  page.value = 1
  archivePage.value = 1
}

async function archive(row) {
  busy.value = true
  actionError.value = ''
  notice.value = ''
  const key = row.is_archived ? 'archived' : 'active'
  const group = data.value?.[key]
  const revert = group ? optimisticUpdate(data, { ...data.value, [key]: { ...group, rows: group.rows.filter(entry => entry.id !== row.id) } }) : () => {}
  try {
    await setDiaryArchived(row, !row.is_archived)
    notice.value = row.is_archived ? '已取消归档。' : '日记已归档。'
    await refresh(true)
    if (day.value) await refreshDetail()
  } catch (cause) { revert(); actionError.value = cause.message }
  finally { busy.value = false }
}

function askDelete(row) {
  actionError.value = ''
  deleting.value = row
  deleteDialog.value.showModal()
}

function cancelDelete() {
  if (busy.value) return
  deleteDialog.value.close()
  deleting.value = null
  actionError.value = ''
}

async function confirmDelete() {
  if (busy.value || !deleting.value) return
  busy.value = true
  actionError.value = ''
  notice.value = ''
  try {
    await deleteDiary(deleting.value)
    deleteDialog.value.close()
    deleting.value = null
    notice.value = '日记已删除。'
    if (day.value) await router.replace('/diary')
    await refresh(true)
  } catch (cause) { actionError.value = cause.message }
  finally { busy.value = false }
}
</script>

<template>
  <section v-if="day" class="diary-page" aria-labelledby="diary-detail-heading">
    <PageHeader :eyebrow-icon="NotebookPen" eyebrow-text="朝夕簿" title="日记详情" title-id="diary-detail-heading"
      show-back back-label="朝夕簿" back-to="/diary" />
    <p v-if="notice" class="muted" role="status">{{ notice }}</p>
    <p v-if="actionError && !deleting" class="status-error" role="alert">{{ actionError }}</p>
    <LoadState v-if="detailLoading" state="loading" />
    <LoadState v-else-if="detailError" state="error" :message="detailError" @retry="refreshDetail" />
    <DiaryCard v-else-if="detail" :entry="detail" :busy="busy || opening" detail @edit="edit" @archive="archive" @remove="askDelete" />
    <LoadState v-else state="empty" message="找不到这篇日记。" />
  </section>
  <section v-else class="diary-page" aria-labelledby="diary-heading">
    <PageHeader class="diary-page-heading" :eyebrow-icon="NotebookPen" eyebrow-text="日记"
      title="朝夕簿" title-id="diary-heading" subtitle="一天一篇，留给后来的自己。" />
    <div class="panel diary-today overflow-hidden">
      <div>
        <p class="muted tabular-nums">{{ today }}</p>
        <strong class="tabular-nums">{{ data?.today ? `今天已写 ${formatter.format(data.today.word_count)} 字` : data ? '今天还没写' : '正在读取今日状态…' }}</strong>
      </div>
      <button class="btn btn-primary diary-touch" type="button" :disabled="opening" @click="edit(today)">
        <PencilLine :size="17" aria-hidden="true" /> 写今天
      </button>
    </div>

    <div class="diary-toolbar" aria-label="日记视图">
      <button class="btn diary-touch" type="button" :class="view === 'timeline' ? 'btn-primary' : 'btn-quiet'"
        :aria-pressed="view === 'timeline'" @click="view = 'timeline'"><List :size="17" aria-hidden="true" /> 时间线</button>
      <button class="btn diary-touch" type="button" :class="view === 'calendar' ? 'btn-primary' : 'btn-quiet'"
        :aria-pressed="view === 'calendar'" @click="view = 'calendar'"><CalendarDays :size="17" aria-hidden="true" /> 日历</button>
    </div>
    <div v-if="view === 'timeline'" class="diary-list-controls">
      <div class="diary-toolbar" aria-label="筛选">
        <button v-for="(label, value) in filters" :key="value" class="btn diary-touch" type="button" :aria-pressed="filter === value"
          :class="filter === value ? 'btn-primary' : 'btn-quiet'" @click="applyFilter(value)">{{ label }}</button>
      </div>
      <label class="diary-search">
        <input v-model="search" type="search" maxlength="100" aria-label="搜索标题或正文" placeholder="搜索标题或正文" />
        <Search :size="17" aria-hidden="true" />
      </label>
    </div>

    <p v-if="notice" class="muted" role="status">{{ notice }}</p>
    <p v-if="actionError && !deleting" class="status-error" role="alert">{{ actionError }}</p>
    <LoadState v-if="loading" state="loading" />
    <div v-else-if="error" class="flex flex-wrap gap-2 items-center">
      <p class="status-error" role="alert">{{ error }}</p>
      <button type="button" class="btn btn-quiet diary-touch" @click="refresh()">重试</button>
    </div>
    <template v-else-if="data">
      <DiaryCalendar v-if="view === 'calendar'" :month="month" :today="today" :dates="returnedMonth === month ? data.dates : []"
        :streak="stats?.streak" @month="selectMonth" @today="goToday" @edit="edit" />
      <template v-else>
        <p v-if="!data.active.total" class="panel diary-empty muted">{{ term || filter !== 'all' ? '没有符合条件的日记。' : '还没有日记。' }}</p>
        <PagedFeed v-else list-class="record-feed" row-class="record-feed-row" :first="data.active.rows" :total="data.active.total" :load-page="number => loadNext('active',number)">
          <template #default="{ row: entry }">
            <DiaryCard :entry="entry" :term="term" :busy="busy || opening" @view="openDetail" @edit="edit" @archive="archive" @remove="askDelete" />
          </template>
        </PagedFeed>
      </template>
      <section aria-labelledby="diary-archived-heading" class="diary-timeline">
        <h2 id="diary-archived-heading" class="panel diary-archive-heading">
          <button class="diary-touch diary-archive-toggle" type="button" :aria-expanded="archiveOpen" aria-controls="diary-archive-content" @click="archiveOpen = !archiveOpen">
            <span>已归档 <small class="muted tabular-nums">{{ data.archived.total }}</small></span>
            <ChevronDown :size="18" :class="{ 'diary-rotate': archiveOpen }" aria-hidden="true" />
          </button>
        </h2>
        <div v-if="archiveOpen" id="diary-archive-content" class="diary-timeline">
          <p v-if="!data.archived.total" class="muted diary-empty">暂无归档日记。</p>
          <PagedFeed v-else list-class="record-feed" row-class="record-feed-row" :first="data.archived.rows" :total="data.archived.total" :load-page="number => loadNext('archived',number)">
            <template #default="{ row: entry }">
              <DiaryCard :entry="entry" :term="appliedTerm" :busy="busy || opening" @view="openDetail" @edit="edit" @archive="archive" @remove="askDelete" />
            </template>
          </PagedFeed>
        </div>
      </section>
      <footer v-if="stats" class="panel diary-stats tabular-nums muted" aria-label="日记统计">
        <span>本月 <strong>{{ formatter.format(stats.monthly) }}</strong> 篇</span>
        <span>连续记录 <strong>{{ formatter.format(stats.streak) }}</strong> 天</span>
        <span>累计 <strong>{{ formatter.format(stats.total) }}</strong> 篇</span>
        <span>总字数 <strong>{{ formatter.format(stats.words) }}</strong></span>
      </footer>
    </template>
  </section>

  <dialog ref="deleteDialog" class="panel diary-delete-dialog" aria-labelledby="diary-delete-heading" @cancel.prevent="cancelDelete">
    <h2 id="diary-delete-heading">删除这篇日记？</h2>
    <p>{{ deleting?.entry_date }} 的日记将进入回收站，30 天内可恢复。到期后会清理关联图片。</p>
    <p v-if="actionError" class="status-error" role="alert">{{ actionError }}</p>
    <footer class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-quiet diary-touch" :disabled="busy" autofocus @click="cancelDelete">取消</button>
      <button type="button" class="btn btn-danger diary-touch" :disabled="busy" @click="confirmDelete">{{ busy ? '正在删除…' : '确认删除' }}</button>
    </footer>
  </dialog>
  <DiaryEditor v-if="editing" :key="editing.key" :day="editing.day" :entry="editing.entry" :calendar="editing.calendar" :remote-available="editing.remoteAvailable"
    @close="closeEditor" @saved="refreshVisible" @reload="edit(editing.day)" />
</template>
