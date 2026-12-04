<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ChevronDown, Ellipsis, Handshake, Phone, Plus, UsersRound, Utensils, X } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import SocialCard from '../components/records/SocialCard.vue'
import SocialEditor from '../components/records/SocialEditor.vue'
import ContactDirectory from '../components/records/ContactDirectory.vue'
import RecordDateFilter from '../components/records/RecordDateFilter.vue'
import RecordStatusIcon from '../components/records/RecordStatusIcon.vue'
import { recordKinds } from '../components/records/recordKinds.js'
import { wanxiangRange } from '../lib/wanxiang.js'
import { localDate } from '../lib/dates.js'
import { startTaskClock } from '../lib/taskClock.js'
import { socialTypes } from '../lib/socialRecords.js'
import { deleteSocialRecord, readSocialRecord, setSocialArchived, socialOverview, socialTypeCounts, subscribeEntries } from '../repository/index.ts'
import '../components/records/recordTheme.css'

const route = useRoute()
const router = useRouter()
const listRoute = { name:'social', params:{id:''} }
const id = computed(() => route.params.id || '')
const directory = computed(() => !id.value && route.query.tab === 'contacts')
const type = ref('')
const person = ref('')
const archived = ref(false)
const today = ref(localDate())
const period = ref('month')
const month = ref('')
const range = computed(() => wanxiangRange(period.value, month.value, today.value))
const filters = computed(() => ({ person:person.value, archived:archived.value, ...range.value }))
const typeMenu = ref(null)
const icons = { '':UsersRound, meal:Utensils, meet:Handshake, call:Phone, other:Ellipsis }
const types = { '':'全部类型', ...socialTypes }
const counts = shallowRef({})
const result = shallowRef(null)
const detail = shallowRef(null)
const loading = ref(true)
const error = ref('')
const message = ref('')
const mutationError = ref('')
const busy = ref(false)
const editing = ref(null)
const deleting = ref(null)
const deleteDialog = ref(null)
let queryVersion = 0
let unsubscribe
let stopClock

const loadNext = page => socialOverview({ ...filters.value, type:type.value, date:today.value, page })

function typeCount(value) {
  return value ? counts.value[value] ?? 0 : Object.values(counts.value).reduce((sum, count) => sum + count, 0)
}

function selectType(value) {
  type.value = value
  typeMenu.value.open = false
  typeMenu.value.querySelector('summary')?.focus()
}

async function refresh(background = false) {
  const version = ++queryVersion
  if (directory.value) return
  if (!background) {
    loading.value = true
    if (id.value) detail.value = null
  }
  error.value = ''
  try {
    if (id.value) {
      const row = await readSocialRecord(id.value)
      if (version === queryVersion) detail.value = row
    } else {
      const [next, totals] = await Promise.all([loadNext(1), socialTypeCounts(filters.value)])
      if (version === queryVersion) {
        result.value = next
        counts.value = totals
      }
    }
  } catch (cause) {
    if (version === queryVersion) error.value = cause.message || '情谊记录暂时无法加载。'
  } finally {
    if (version === queryVersion) loading.value = false
  }
}

onMounted(() => {
  stopClock = startTaskClock(() => { today.value = localDate() })
  watch([type, filters, id, directory], () => refresh(), { immediate:true })
  unsubscribe = subscribeEntries(() => { if (!busy.value) void refresh(true) })
})
onBeforeUnmount(() => { unsubscribe?.(); stopClock?.(); queryVersion++ })

function choosePerson(name) {
  person.value = name
  type.value = ''
  period.value = 'all'
  month.value = ''
  if (id.value) void router.push(listRoute)
}

function openEditor(row = null) {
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
  }
  editing.value = null
  message.value = row.photoCleanupPending ? '情谊记录已保存，照片清理待重试。' : '情谊记录已保存。'
  void refresh(true)
}

async function toggleArchive(row) {
  if (busy.value) return
  busy.value = true
  mutationError.value = ''
  message.value = ''
  try {
    await setSocialArchived(row.id, !row.is_archived, row.updated_at)
    message.value = row.is_archived ? '已取消归档。' : '情谊记录已归档。'
    await refresh(true)
  } catch (cause) { mutationError.value = cause.message }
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
    if (id.value) await router.replace(listRoute)
    message.value = response?.photoCleanupPending ? '情谊记录已删除，照片清理待重试。' : '情谊记录已删除。'
    await refresh(true)
  } catch (cause) { mutationError.value = cause.message }
  finally { busy.value = false }
}
</script>

<template>
  <section class="social-page record-theme record-theme-social">
    <PageHeader class="social-page-header" :title="id ? '情谊记录详情' : '万象留痕 · 人间留味'"
      :subtitle="id ? undefined : recordKinds.social.description" show-back
      :back-label="id ? '人间留味' : '万象留痕'" :back-to="id ? listRoute : '/wanxiang'">
      <template v-if="!id && !directory" #actions>
        <button type="button" class="btn btn-primary min-h-11" @click="openEditor()"><Plus :size="18" aria-hidden="true" /> 添加情谊记录</button>
      </template>
    </PageHeader>

    <nav v-if="!id" class="flex gap-2" aria-label="人间留味视图">
      <RouterLink :to="listRoute" class="btn min-h-11" :class="directory?'btn-quiet':'btn-primary'" :aria-current="directory?undefined:'page'">记录</RouterLink>
      <RouterLink :to="{...listRoute, query:{tab:'contacts'}}" class="btn min-h-11" :class="directory?'btn-primary':'btn-quiet'" :aria-current="directory?'page':undefined">好友录</RouterLink>
    </nav>
    <ContactDirectory v-if="directory" />
    <template v-else>
      <template v-if="!id">
        <div class="flex flex-wrap items-end gap-2" aria-label="情谊记录筛选">
          <RecordDateFilter v-model:period="period" v-model:month="month" />
          <label class="grid gap-1 text-sm muted">归档状态
            <select v-model="archived" class="field min-h-11">
              <option :value="false">未归档</option>
              <option :value="true">已归档</option>
            </select>
          </label>
          <button v-if="person" type="button" class="btn btn-quiet social-touch" :aria-label="`清除参与人筛选 ${person}`" @click="person = ''">{{ person }} <X :size="14" /></button>
        </div>
        <details ref="typeMenu" class="social-type-select" data-back-menu @keydown.esc.stop="typeMenu.open = false; typeMenu.querySelector('summary')?.focus()">
          <summary class="panel social-type-card p-4 min-h-11">
            <RecordStatusIcon :icon="icons[type]" />
            <span class="grid gap-1">
              <strong>{{ types[type] }}</strong>
              <span class="muted text-sm tabular-nums">{{ loading ? '正在统计…' : error ? '统计暂不可用' : `记录 ${typeCount(type)} 条` }}</span>
            </span>
            <ChevronDown :size="18" class="muted ml-auto shrink-0" aria-hidden="true" />
          </summary>
          <ul class="panel social-type-options" aria-label="情谊类型">
            <li v-for="(label, value) in types" :key="value">
              <button class="btn w-full min-h-11 justify-between" :class="type === value ? 'btn-primary' : 'btn-quiet'" type="button" :aria-pressed="type === value" @click="selectType(value)">
                <span>{{ label }}</span><span class="tabular-nums">{{ loading || error ? '—' : typeCount(value) + ' 条' }}</span>
              </button>
            </li>
          </ul>
        </details>
      </template>

      <p v-if="message" class="muted" role="status">{{ message }}</p>
      <p v-if="mutationError && !deleting" class="status-error" role="alert">{{ mutationError }}</p>
      <LoadState v-if="loading" state="loading" />
      <LoadState v-else-if="error" state="error" :message="error" @retry="refresh()" />
      <template v-else-if="id">
        <SocialCard v-if="detail" :record="detail" :busy="busy" detail @edit="openEditor" @archive="toggleArchive" @delete="askDelete" @person="choosePerson" />
        <LoadState v-else state="empty" message="找不到这条情谊记录。" />
      </template>
      <template v-else-if="result">
        <LoadState v-if="!result.total" state="empty" :message="archived ? '暂无符合条件的已归档情谊记录。' : '暂无符合条件的情谊记录。'" />
        <PagedFeed v-else list-class="record-feed" row-class="record-feed-row" :first="result.rows" :total="result.total" :load-page="loadNext">
          <template #default="{ row }">
            <SocialCard v-memo="[row.id, row.updated_at, busy]" :record="row" :busy="busy"
              @view="router.push({name:'social',params:{id:row.id}})" @edit="openEditor" @archive="toggleArchive" @delete="askDelete" @person="choosePerson" />
          </template>
        </PagedFeed>
      </template>
    </template>
  </section>

  <dialog ref="deleteDialog" class="panel social-dialog" aria-labelledby="social-delete-title" @cancel.prevent="cancelDelete">
    <h2 id="social-delete-title" class="font-bold">将情谊记录移入回收站？</h2>
    <p>「{{ deleting?.title }}」将进入回收站，30 天内可恢复。到期后会清理关联图片。</p>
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
.social-type-select { position: relative; z-index: 2; }
.social-type-card { display: flex; align-items: center; width: 100%; gap: .65rem; cursor: pointer; list-style: none; }
.social-type-card::-webkit-details-marker { display: none; }
.social-type-card :deep(.record-status-icon) { flex: 0 0 2.5rem; }
.social-type-options { position: absolute; top: 100%; inset-inline: 0; padding: .45rem; display: grid; gap: .25rem; }
.social-touch { min-width: 44px; min-height: 44px; overflow-wrap: anywhere; text-align: start; }
.social-dialog { color: var(--text); width: min(26rem, calc(100% - 1.5rem)); margin: auto; padding: .85rem; }
.social-dialog[open] { display: grid; gap: .65rem; }
.social-dialog::backdrop { background: rgb(25 20 33 / 52%); }
</style>
