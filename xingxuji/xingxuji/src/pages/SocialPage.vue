<script setup>
import { optimisticUpdate } from '../lib/optimisticUpdate.js'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import { activeArchiveId } from '../repository/index.ts'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import SocialCard from '../components/records/SocialCard.vue'
import SocialEditor from '../components/records/SocialEditor.vue'
import ContactDirectory from '../components/records/ContactDirectory.vue'
import RecordDateFilter from '../components/records/RecordDateFilter.vue'
import { wanxiangRange } from '../lib/wanxiang.js'
import { localDate } from '../lib/dates.js'
import { startTaskClock } from '../lib/taskClock.js'
import PageHeader from '../components/PageHeader.vue'
import { recordKinds } from '../components/records/recordKinds.js'
import { RECORD_PAGE_SIZE, deleteSocialRecord, readSocialRecord, setSocialArchived, socialOverview, subscribeEntries } from '../repository/index.ts'
import { socialTypes } from '../lib/socialRecords.js'

const route = useRoute()
const router = useRouter()
const type = ref('')
const person = ref('')
const archived = ref(false)
const today = ref(localDate())
const period = ref('month')
const month = ref('')
const range = computed(()=>wanxiangRange(period.value,month.value,today.value))
const directory = computed(()=>route.query.tab==='contacts')
const page = ref(1)
const result = ref(null)
const loading = ref(true)
const error = ref('')
const message = ref('')
const mutationError = ref('')
const busy = ref(false)
const editing = ref(null)
const deleting = ref(null)
const detail = ref(null)
const detailLoading = ref(false)
const detailError = ref('')
const detailDialog = ref(null)
const deleteDialog = ref(null)
const lastPage = computed(() => Math.max(1, Math.ceil((result.value?.total ?? 0) / RECORD_PAGE_SIZE)))
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })
let queryVersion = 0
let detailVersion = 0
let unsubscribe
let stopClock

const loadNext = number => socialOverview({type:type.value,person:person.value,archived:archived.value,date:today.value,page:number,...range.value})

async function refresh(background = false) {
  const version = ++queryVersion
  if (directory.value) return
  if (!background) loading.value = true
  error.value = ''
  try {
    const next = await loadNext(page.value)
    if (version !== queryVersion) return
    const max = Math.max(1, Math.ceil(next.total / RECORD_PAGE_SIZE))
    if (page.value > max) page.value = max
    else result.value = next
  } catch (cause) {
    if (version === queryVersion) error.value = cause.message || '情谊记录暂时无法加载。'
  } finally {
    if (version === queryVersion) loading.value = false
  }
}

async function refreshDetail(id, background = false) {
  const version = ++detailVersion
  if (!id) {
    detailDialog.value?.close()
    detail.value = null
    return
  }
  if (!background) {
    detail.value = null
    detailLoading.value = true
    if (!detailDialog.value?.open) detailDialog.value?.showModal()
  }
  detailError.value = ''
  try {
    const row = await readSocialRecord(id)
    if (version === detailVersion) detail.value = row
  } catch (cause) {
    if (version === detailVersion) detailError.value = cause.message
  } finally {
    if (version === detailVersion) detailLoading.value = false
  }
}

onMounted(() => {
  stopClock=startTaskClock(()=>{today.value=localDate()})
  watch(range,()=>{page.value=1},{flush:'sync'})
  watch([type, person, archived, range, page, directory], () => refresh(), { immediate: true })
  watch(() => route.params.id, id => refreshDetail(id), { immediate: true })
  unsubscribe = subscribeEntries(() => {
    void refresh(true)
    if (route.params.id && !busy.value) void refreshDetail(route.params.id, true)
  })
})
onBeforeUnmount(() => { unsubscribe?.(); stopClock?.(); queryVersion++; detailVersion++ })

function choosePerson(name) {
  person.value = name
  type.value = ''
  period.value = 'all'
  month.value = ''
  page.value = 1
  if (route.params.id) void closeDetail()
}

function closeDetail() {
  return router.replace({ name: 'social', params: { id: '' } })
}

function dismissDetail() {
  const target = router.resolve({ name: 'social', params: { id: '' } })
  if (router.options.history.state.back === target.fullPath) router.back()
  else void closeDetail()
}

function openDetail(row) {
  return router.push({ name: 'social', params: { id: row.id } })
}

async function openEditor(row = null) {
  if (route.params.id) await closeDetail()
  editing.value = { row }
}

function saved(row) {
  if (!editing.value?.row) {
    archived.value = false
    if (type.value && type.value !== row.type) type.value = ''
    if (person.value && !row.people.includes(person.value)) person.value = ''
    if (range.value.dateFrom && row.record_date < range.value.dateFrom || range.value.dateTo && row.record_date > range.value.dateTo) {
      period.value = 'all'
      month.value = ''
    }
    page.value = 1
  }
  editing.value = null
  message.value = row.photoCleanupPending ? '情谊记录已保存，照片清理待重试。' : '情谊记录已保存。'
}

async function toggleArchive(row) {
  busy.value = true
  message.value = ''
  mutationError.value = ''
  const revert = result.value ? optimisticUpdate(result, { ...result.value, rows: result.value.rows.filter(item => item.id !== row.id) }) : () => {}
  try {
    await setSocialArchived(row.id, !row.is_archived, row.updated_at)
    if (route.params.id) await closeDetail()
    message.value = row.is_archived ? '情谊记录已恢复。' : '情谊记录已归档。'
  } catch (cause) { revert(); mutationError.value = cause.message }
  finally { busy.value = false }
}

function askDelete(row) {
  deleting.value = row
  mutationError.value = ''
  deleteDialog.value.showModal()
}

function cancelDelete() {
  if (busy.value) return
  deleteDialog.value.close()
  deleting.value = null
  mutationError.value = ''
}

async function confirmDelete() {
  if (!deleting.value || busy.value) return
  busy.value = true
  message.value = ''
  mutationError.value = ''
  try {
    const response = await deleteSocialRecord(deleting.value.id)
    deleteDialog.value.close()
    deleting.value = null
    if (route.params.id) await closeDetail()
    message.value = response?.photoCleanupPending ? '情谊记录已删除，照片清理待重试。' : '情谊记录已删除。'
  } catch (cause) { mutationError.value = cause.message }
  finally { busy.value = false }
}
</script>

<template>
  <section class="social-page">
    <PageHeader class="social-page-header" title="万象留痕 · 人间留味" :subtitle="recordKinds.social.description"
      show-back back-label="万象留痕" back-to="/liuyin">
      <template #actions>
        <button v-if="!directory" type="button" class="btn btn-primary min-h-11" @click="openEditor()"><Plus :size="18" aria-hidden="true" /> 添加情谊记录</button>
      </template>
    </PageHeader>

    <nav class="flex gap-2" aria-label="人间留味视图">
      <RouterLink :to="{name:'social',params:{id:''}}" class="btn min-h-11" :class="directory?'btn-quiet':'btn-primary'" :aria-current="directory?undefined:'page'">记录</RouterLink>
      <RouterLink :to="{name:'social',params:{id:''},query:{tab:'contacts'}}" class="btn min-h-11" :class="directory?'btn-primary':'btn-quiet'" :aria-current="directory?'page':undefined">好友录</RouterLink>
    </nav>
    <ContactDirectory v-if="directory" />
    <template v-else>
    <div class="panel social-filters" aria-label="情谊记录筛选">
      <div class="flex flex-wrap gap-1" aria-label="类型">
        <button type="button" class="btn social-touch" :class="type === '' ? 'btn-primary' : 'btn-quiet'"
          :aria-pressed="type === ''" @click="type = ''; page = 1">全部类型</button>
        <button v-for="(label, value) in socialTypes" :key="value" type="button" class="btn social-touch"
          :class="type === value ? 'btn-primary' : 'btn-quiet'" :aria-pressed="type === value" @click="type = value; page = 1">{{ label }}</button>
      </div>
      <RecordDateFilter v-model:period="period" v-model:month="month" />
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="btn btn-quiet social-touch" :aria-pressed="archived" @click="archived = !archived; page = 1">{{ archived ? '已归档' : '未归档' }}</button>
        <button v-if="person" type="button" class="btn btn-quiet social-touch" :aria-label="`清除参与人筛选 ${person}`" @click="person = ''; page = 1">{{ person }} <X :size="14" /></button>
      </div>
    </div>

    <div v-if="result && !error" class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div class="panel social-stat"><h2>本月记录</h2><p class="tabular-nums">{{ result.monthlyCount }} 条</p></div>
      <div v-if="person" class="panel social-stat">
        <h2>与 {{ person }} 今年见面</h2>
        <p class="tabular-nums">{{ result.meetingCount }} 次</p>
        <p v-if="result.lastMeeting" class="muted tabular-nums">最近一次 {{ result.lastMeeting }}</p>
      </div>
      <div v-if="result.topPeople.length" class="panel social-stat">
        <h2>今年常往来的人</h2>
        <ul class="flex flex-wrap gap-1">
          <li v-for="item in result.topPeople" :key="item.name">
            <button type="button" class="btn btn-quiet social-touch tabular-nums" @click="choosePerson(item.name)">{{ item.name }} · {{ item.count }} 次</button>
          </li>
        </ul>
      </div>
      <div v-if="result.monthlyCost != null || result.yearlyCost != null" class="panel social-stat">
        <h2>花费合计</h2>
        <p v-if="result.monthlyCost != null" class="tabular-nums">本月 {{ currency.format(result.monthlyCost) }}</p>
        <p v-if="result.yearlyCost != null" class="tabular-nums">今年 {{ currency.format(result.yearlyCost) }}</p>
      </div>
    </div>

    <p v-if="message" class="muted" role="status">{{ message }}</p>
    <p v-if="mutationError && !deleting && !route.params.id" class="status-error" role="alert">{{ mutationError }}</p>
    <LoadState v-if="loading" state="loading" />
    <div v-else-if="error" class="flex items-center gap-2"><p class="status-error" role="alert">{{ error }}</p><button class="btn btn-quiet social-touch" @click="refresh()">重试</button></div>
    <template v-else-if="result">
      <p class="muted tabular-nums">共 {{ result.total }} 条情谊记录</p>
      <p v-if="!result.total" class="panel social-stat muted">{{ archived ? '暂无符合条件的已归档情谊记录。' : '暂无符合条件的情谊记录。' }}</p>
      <PagedFeed v-else list-class="record-feed" row-class="record-feed-row" :first="result.rows" :total="result.total" :load-page="loadNext">
        <template #default="{ row }">
          <SocialCard :record="row" :busy="busy" @view="openDetail" @edit="openEditor" @archive="toggleArchive" @delete="askDelete" @person="choosePerson" />
        </template>
      </PagedFeed>
    </template>
    </template>
  </section>

  <dialog ref="detailDialog" class="panel social-dialog" aria-labelledby="social-detail-title" @cancel.prevent="dismissDetail">
    <header class="flex justify-between items-center gap-2">
      <h2 id="social-detail-title">情谊记录详情</h2>
      <button type="button" class="btn btn-quiet social-touch" aria-label="关闭详情" @click="dismissDetail"><X :size="18" /></button>
    </header>
    <p v-if="detailLoading" class="muted" role="status">正在加载详情…</p>
    <p v-else-if="detailError" class="status-error" role="alert">{{ detailError }}</p>
    <SocialCard v-else-if="detail" :record="detail" :busy="busy" detail @edit="openEditor" @archive="toggleArchive" @delete="askDelete" @person="choosePerson" />
    <p v-else class="muted">找不到这条情谊记录。</p>
    <p v-if="mutationError && !deleting" class="status-error" role="alert">{{ mutationError }}</p>
  </dialog>
  <dialog ref="deleteDialog" class="panel social-dialog social-confirm" aria-labelledby="social-delete-title" @cancel.prevent="cancelDelete">
    <h2 id="social-delete-title">{{ activeArchiveId ? '将情谊记录移入回收站？' : '永久删除情谊记录？' }}</h2>
    <p>「{{ deleting?.title }}」及其上传的照片{{ activeArchiveId ? '将移入回收站，保留 30 天。' : '将一并删除，无法恢复。' }}</p>
    <p v-if="mutationError" class="status-error" role="alert">{{ mutationError }}</p>
    <footer class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-quiet social-touch" :disabled="busy" autofocus @click="cancelDelete">取消</button>
      <button type="button" class="btn btn-danger social-touch" :disabled="busy" @click="confirmDelete">{{ busy ? '正在删除…' : '确认删除' }}</button>
    </footer>
  </dialog>
  <SocialEditor v-if="editing" :record="editing.row" @close="editing = null" @saved="saved" />
</template>

<style scoped>
.social-page { display: grid; gap: 1rem; min-width: 0; }
.social-page-header { margin-bottom: 0; }
.social-filters, .social-stat { display: grid; align-content: start; gap: .4rem; min-width: 0; overflow: hidden; padding: .75rem; }
.social-stat h2, .social-dialog h2 { font-weight: 700; overflow-wrap: anywhere; }
.social-stat p, .social-dialog p { margin: 0; overflow-wrap: anywhere; }
.social-touch { min-width: 44px; min-height: 44px; overflow-wrap: anywhere; text-align: start; }
.social-dialog { color: var(--text); width: min(48rem, calc(100% - 1.5rem)); max-height: calc(100dvh - 1.5rem); margin: auto; padding: .85rem; }
.social-dialog[open] { display: grid; gap: .65rem; }
.social-dialog::backdrop { background: rgb(25 20 33 / 52%); }
.social-confirm { width: min(26rem, calc(100% - 1.5rem)); }
</style>
