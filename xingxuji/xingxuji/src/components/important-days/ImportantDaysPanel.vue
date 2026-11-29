<script setup>
import { activeArchiveId } from '../../repository/index.ts'
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { Plus } from 'lucide-vue-next'
import { deleteEntry, listImportantDays, setArchived, subscribeEntries } from '../../repository/index.ts'
import { describeImportantDay, importantDayToday } from '../../lib/importantDays.js'
import { startTaskClock } from '../../lib/taskClock.js'
import PagedFeed from '../PagedFeed.vue'
import LoadState from '../LoadState.vue'
import ImportantDayCard from './ImportantDayCard.vue'
import ImportantDayForm from './ImportantDayForm.vue'

const today = ref(importantDayToday())
const archived = ref(false)
const form = ref(null)
const deleting = ref(null)
const deleteDialog = ref(null)
const error = ref('')
const notice = ref('')
const busy = ref(false)
const loading = ref(false)
const results = reactive({})
const groups = computed(() => archived.value ? ['all'] : ['current', 'past'])
let request = 0
let unsubscribe
let stopClock

const loadPage = (group,page) => listImportantDays(today.value, archived.value, group, page)

async function load() {
  const version = ++request
  loading.value = true
  try {
    const next = await Promise.all(groups.value.map(async group => [group, await loadPage(group,1)]))
    if (version !== request) return
    Object.assign(results, Object.fromEntries(next))
    error.value = ''
  } catch (cause) { if (version === request) error.value = cause.message }
  finally { if (version === request) loading.value = false }
}

function refresh() {
  const now = new Date()
  const currentDay = importantDayToday(now)
  today.value = currentDay
  void load()
}

onMounted(() => {
  stopClock = startTaskClock(refresh)
  unsubscribe = subscribeEntries(event => { if (event?.detail?.kind !== 'task') refresh() }, { visibility: false })
})
onUnmounted(() => { request++; unsubscribe?.(); stopClock?.() })
watch(archived, load)

function startEditing(entry = null) {
  if (today.value !== importantDayToday()) refresh()
  form.value = { entry }
  notice.value = ''
}
function saved(edited) { form.value = null; notice.value = edited ? '重要日已更新。' : '重要日已添加。' }

async function archive(entry) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await setArchived(entry.id, !entry.is_archived)
    notice.value = entry.is_archived ? '重要日已恢复。' : '重要日已归档。'
  } catch (cause) { error.value = cause.message }
  finally { busy.value = false }
}

function requestDelete(entry) { deleting.value = entry; error.value = ''; deleteDialog.value.showModal() }
function closeDelete() { if (!busy.value) { deleteDialog.value.close(); deleting.value = null } }

async function remove() {
  if (!deleting.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await deleteEntry(deleting.value.id)
    deleteDialog.value.close()
    deleting.value = null
    notice.value = '重要日已删除。'
  } catch (cause) { error.value = cause.message }
  finally { busy.value = false }
}
</script>

<template>
  <section class="panel important-day-panel" aria-labelledby="important-days-title" :aria-busy="loading">
    <header class="day-panel-heading">
      <h2 id="important-days-title">重要日记录</h2>
      <button v-if="!archived" class="btn btn-quiet day-touch" type="button" @click="startEditing()"><Plus :size="16" /> 添加重要日</button>
    </header>
    <p v-if="notice" class="muted day-status" role="status">{{ notice }}</p>
    <LoadState v-if="error && !deleting" state="error" :message="error" @retry="load" />
    <LoadState v-if="loading && !groups.some(group => results[group])" state="loading" />
    <p v-else-if="groups.every(group => !results[group]?.total) && !error" class="empty-state">{{ archived ? '还没有已归档的重要日。' : '还没有重要日记录。' }}</p>
    <template v-else>
      <template v-for="group in groups" :key="group">
        <component :is="group === 'past' ? 'details' : 'div'" v-if="results[group]?.total" class="day-group">
          <summary v-if="group === 'past'" class="day-expired">已结束（{{ results.past.total }}）</summary>
          <PagedFeed list-class="day-list" :first="results[group].rows" :total="results[group].total"
            :load-page="page => loadPage(group,page)">
            <template #default="{ row }">
            <ImportantDayCard :item="describeImportantDay(row,today)" :busy="busy"
              @edit="startEditing" @archive="archive" @remove="requestDelete" />
            </template>
          </PagedFeed>
        </component>
      </template>
    </template>
    <button class="btn btn-quiet day-touch day-archive-toggle" type="button" @click="archived = !archived">{{ archived ? '返回重要日' : '查看已归档重要日' }}</button>
    <ImportantDayForm v-if="form" :entry="form.entry" :today="today" @close="form = null" @saved="saved" />
    <dialog ref="deleteDialog" class="panel delete-day" aria-labelledby="delete-day-title" @cancel.prevent="closeDelete">
      <h3 id="delete-day-title">删除重要日</h3>
      <p>确定删除「{{ deleting?.title }}」？{{ activeArchiveId ? '可在 30 天内从回收站恢复。' : '删除后无法恢复。' }}</p>
      <p v-if="deleting && error" class="status-error" role="alert">{{ error }}</p>
      <div class="flex flex-wrap justify-end gap-2">
        <button class="btn btn-quiet day-touch" type="button" :disabled="busy" autofocus @click="closeDelete">取消</button>
        <button class="btn btn-danger day-touch" type="button" :disabled="busy" @click="remove">{{ busy ? '正在删除…' : '确认删除' }}</button>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.important-day-panel { min-width: 0; padding: clamp(17px, 2.45vw, 28px); }
.day-panel-heading, .day-pagination { display: flex; align-items: center; justify-content: space-between; gap: .5rem; flex-wrap: wrap; }
h2 { margin: 0; font-size: 1.15rem; font-weight: 700; }
.day-touch { min-width: 44px; min-height: 44px; }
:deep(.day-list) { display: grid; gap: .5rem; margin: .55rem 0 0; padding: 0; list-style: none; }
.day-status, .day-pagination { margin: .45rem 0 0; font-size: .82rem; }
.day-expired { cursor: pointer; min-height: 44px; padding: .65rem 0; color: var(--muted); }
.day-archive-toggle { margin-top: .65rem; }
.delete-day { width: min(28rem, calc(100% - 1.5rem)); margin: auto; padding: 1rem; color: var(--text); }
.delete-day::backdrop { background: rgb(25 20 33 / 52%); }
.delete-day h3 { font-size: 1.08rem; font-weight: 700; }
.delete-day p { margin: .5rem 0 1rem; overflow-wrap: anywhere; }
</style>
