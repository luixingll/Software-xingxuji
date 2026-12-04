<script setup>
import { computed, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Plus } from 'lucide-vue-next'
import PagedFeed from '../PagedFeed.vue'
import LoadState from '../LoadState.vue'
import TaskForm from './TaskForm.vue'
import TaskRow from './TaskRow.vue'
import { listTasks, readDashboardTask, removeTask, saveTask, subscribeEntries } from '../../repository/index.ts'
import { localDate } from '../../lib/dates.js'
import { startTaskClock } from '../../lib/taskClock.js'

defineEmits(['start'])
const archived = ref(false)
const futureOpen = ref(false)
const form = ref(false)
const today = ref(localDate())
const loading = ref(false)
const error = ref('')
const changes = reactive(new Set())
const route = useRoute()
const selectedId = computed(() => route.name === 'study' && typeof route.query.task === 'string' ? route.query.task : '')
const selected = ref(null)
const selectedPanel = ref(null)
const selectionMessage = ref('')
let selectionRequest = 0
async function refreshSelection(scroll = false) {
  const version = ++selectionRequest
  const id = selectedId.value
  if (!id) return
  try {
    const row = await readDashboardTask(id)
    if (version !== selectionRequest || id !== selectedId.value) return
    selected.value = row
    selectionMessage.value = row ? '' : '这条任务已移除或无法访问。'
  } catch {
    if (version !== selectionRequest) return
    selectionMessage.value = '暂时无法读取这条任务。'
  }
  if (scroll && version === selectionRequest) {
    await nextTick()
    selectedPanel.value?.focus({ preventScroll:true })
    selectedPanel.value?.scrollIntoView({ block:'center' })
  }
}
watch(selectedId, () => {
  selected.value = null
  selectionMessage.value = ''
  void refreshSelection(true)
}, { immediate:true })
const definitions = [
  { id: 'today', label: '待办 · 今天' },
  { id: 'overdue', label: '过往待办' },
  { id: 'future', label: '后续待办' },
]
const groups = computed(() => archived.value ? [{ id: 'archived', label: '已归档' }] : definitions)
const results = reactive({})
let request = 0
let stopClock
let unsubscribe

async function load(group = null) {
  const version = ++request
  loading.value = true
  try {
    const visible = groups.value.map(item => item.id)
    const ids = group && visible.includes(group) && visible.every(id => results[id]) ? [group] : visible
    const entries = await Promise.all(ids.map(async id => [id, await listTasks(id, today.value, 1)]))
    if (version !== request) return
    Object.assign(results, Object.fromEntries(entries))
    error.value = ''
  } catch (cause) { if (version === request) error.value = cause.message }
  finally { if (version === request) loading.value = false }
}

function refresh(date) {
  today.value = date
  void load()
}

function connect() {
  if (stopClock) return
  stopClock = startTaskClock(refresh)
  unsubscribe = subscribeEntries(() => { void load(); void refreshSelection(!selected.value) }, { visibility: false, poll: false })
}
function disconnect() {
  stopClock?.()
  stopClock = undefined
  unsubscribe?.()
  request++
  selectionRequest++
}
onMounted(connect)
onActivated(connect)
onDeactivated(disconnect)
onUnmounted(disconnect)

function showArchive() {
  form.value = false
  archived.value = !archived.value
  void load()
}

async function change(task, patch) {
  if (changes.size) return
  changes.add(task.id)
  error.value = ''
  const group = groups.value.find(({id}) => results[id]?.rows.some(row => row.id === task.id))?.id
  const initial = results[group]
  if (initial) results[group] = { rows: initial.rows.filter(row => row.id !== task.id), total: initial.total - 1 }
  try {
    if (patch) await saveTask({ id: task.id, expectedUpdatedAt: task.updated_at, ...patch })
    else await removeTask(task.id)
  } catch (cause) { if (initial) results[group] = initial; error.value = cause.message }
  finally { changes.delete(task.id) }
}
</script>

<template>
  <section class="panel min-w-0" aria-labelledby="study-task-title" :aria-busy="loading">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h2 id="study-task-title">待办任务</h2>
      <button v-if="!archived" class="btn btn-quiet" type="button" :aria-expanded="form" @click="form = !form"><Plus :size="16" /> 添加任务</button>
    </header>
    <TaskForm v-if="form" class="mt-3" :date="today" @cancel="form = false" @saved="form = false" />
    <section v-if="selectedId" ref="selectedPanel" tabindex="-1" class="selected-task" aria-label="今日动态中的任务">
      <h3>今日动态中的任务</h3>
      <TaskRow v-if="selected" as="div" :task="selected" :busy="changes.has(selected.id)"
        @toggle="change(selected, { status:selected.status === 'done' ? 'pending' : 'done' })" />
      <p v-else role="status">{{ selectionMessage || '正在读取任务…' }}</p>
      <button v-if="selectionMessage" type="button" class="btn btn-quiet" @click="refreshSelection()">重新加载</button>
    </section>
    <p v-if="error" class="status-error" role="alert">{{ error }}</p>
    <section v-for="group in groups" :key="group.id" class="task-group">
      <h3 v-if="group.id !== 'future'">{{ group.label }}（{{ results[group.id]?.total ?? 0 }}）</h3>
      <button v-else class="btn btn-quiet" type="button" :aria-expanded="futureOpen" @click="futureOpen = !futureOpen">
        {{ group.label }}（{{ results[group.id]?.total ?? 0 }}） <span aria-hidden="true">{{ futureOpen ? '▴' : '▾' }}</span>
      </button>
      <div v-if="group.id !== 'future' || futureOpen">
        <LoadState v-if="loading && !results[group.id]" state="loading" />
        <p v-else-if="!results[group.id]?.rows.length" class="muted text-sm">暂无任务</p>
        <PagedFeed v-else tag="ul" row-tag="li" list-class="task-list" :estimate="85"
          :first="results[group.id].rows" :total="results[group.id].total" :load-page="number => listTasks(group.id, today, number)">
          <template #default="{ row: task }">
          <TaskRow as="div" :task="task" :busy="changes.has(task.id)"
            @toggle="change(task, { status: 'done' })">
            <template #actions>
              <button v-if="!archived" class="btn btn-quiet" type="button" :disabled="changes.has(task.id)" @click="$emit('start', task)">开始专注</button>
              <button v-if="group.id === 'overdue'" class="btn btn-quiet" type="button" :disabled="changes.has(task.id)" @click="change(task, { plan_date: today })">移到今天</button>
              <button v-if="group.id === 'overdue' || archived" class="btn btn-quiet" type="button" :disabled="changes.has(task.id)" @click="change(task, { is_archived: !archived })">{{ archived ? '恢复' : '归档' }}</button>
              <button v-if="archived" class="btn btn-quiet" type="button" :disabled="changes.has(task.id)" @click="change(task, null)">删除</button>
            </template>
          </TaskRow>
          </template>
        </PagedFeed>
      </div>
    </section>
    <button class="btn btn-quiet mt-3" type="button" @click="showArchive">{{ archived ? '返回待办任务' : '查看已归档任务' }}</button>
  </section>
</template>

<style scoped>
.panel { padding: clamp(1rem, 2.45vw, 1.75rem); }
h2, h3 { font-weight: 700; }
h2 { font-size: 1.1rem; }
h3 { margin: 0 0 .35rem; font-size: .9rem; }
.task-group { margin-top: .9rem; }
.selected-task { margin-top: .75rem; padding: .75rem; border: 1px solid var(--accent); border-radius: .75rem; }
:deep(.task-list) { list-style: none; padding: 0; margin: 0; }
</style>
