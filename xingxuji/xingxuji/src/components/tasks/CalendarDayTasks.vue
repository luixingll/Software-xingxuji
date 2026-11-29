<script setup>
import { onUnmounted, ref, watch } from 'vue'
import { calendarTaskSummary, removeTask, listTasks, saveTask, subscribeEntries } from '../../repository/index.ts'
import { formatAccountDuration } from '../../repository/index.ts'
import PagedFeed from '../PagedFeed.vue'
import TaskForm from './TaskForm.vue'
import TaskRow from './TaskRow.vue'

const props = defineProps({ date: { type: String, required: true }, today: { type: String, required: true } })
const rows = ref([]), summary = ref(null), editor = ref(null), busy = ref(null), removing = ref(null)
const skeleton = ref(false), error = ref('')
let version = 0
async function load() {
  const request = ++version
  const timer = setTimeout(() => { if (request === version && !summary.value) skeleton.value = true }, 300)
  try {
    const [tasks, totals] = await Promise.all([listTasks('day', props.date, 1), calendarTaskSummary(props.date)])
    if (request !== version) return
    rows.value = tasks.rows
    summary.value = totals
  } catch (cause) {
    if (request === version) error.value = cause.message
  } finally {
    clearTimeout(timer)
    if (request === version) skeleton.value = false
  }
}
watch(() => props.date, () => {
  rows.value = []; summary.value = null; editor.value = null; error.value = ''
  void load()
}, { immediate: true })
const unsubscribe = subscribeEntries(load, { poll: false })
onUnmounted(() => { unsubscribe(); version++ })

async function change(task, patch) {
  if (busy.value) return
  busy.value = task.id
  error.value = ''
  const day = props.date
  const previousRows = rows.value
  const previousSummary = summary.value
  if (patch.status) {
    const completed = patch.status === 'done'
    rows.value = rows.value.map(row => row.id === task.id ? { ...row, status: patch.status, is_completed: completed } : row)
      .sort((a,b) => Number(a.is_completed) - Number(b.is_completed) || a.created_at.localeCompare(b.created_at))
    if (summary.value) summary.value = { ...summary.value, done: summary.value.done + Number(completed) - Number(task.is_completed) }
  }
  try { await saveTask({ id: task.id, expectedUpdatedAt: task.updated_at, ...patch }) }
  catch (cause) {
    if (day === props.date) {
      rows.value = previousRows
      summary.value = previousSummary
      error.value = cause.message
    }
  }
  finally { busy.value = null }
}
async function remove() {
  const task = removing.value
  busy.value = task.id
  error.value = ''
  try { await removeTask(task.id); removing.value = null }
  catch (cause) { error.value = cause.message }
  finally { busy.value = null }
}
</script>

<template>
  <section class="calendar-day-tasks" aria-label="待办任务">
    <header class="flex flex-wrap items-center justify-between gap-2">
      <h4>待办任务</h4>
      <button class="btn btn-quiet" type="button" @click="editor = {}">添加任务</button>
    </header>
    <p v-if="summary" class="muted tabular-nums">
      {{ date === today ? '今日任务' : '当日任务' }} {{ summary.done }}/{{ summary.total }} 完成 · 专注 {{ formatAccountDuration(summary.focus) }}
    </p>
    <TaskForm v-if="editor" :key="editor.id || 'new'" :date="date" :task="editor.id ? editor : undefined"
      @saved="editor = null" @cancel="editor = null" />
    <p v-if="error" class="status-error task-feedback" role="alert">{{ error }}</p>
    <div v-if="skeleton" class="task-skeleton" role="status" aria-label="正在加载待办任务"></div>
    <p v-if="summary && !summary.total" class="muted">{{ date === today ? '今天还没有安排待办任务' : '当天还没有安排待办任务' }}</p>
    <PagedFeed v-if="rows.length" tag="ul" row-tag="li" list-class="list-none p-0" :estimate="85"
      :first="rows" :total="summary?.total" :load-page="page => listTasks('day', date, page)">
      <template #default="{ row: task }">
      <TaskRow as="div" :task="task" :busy="busy === task.id" :today="today" calendar movable
        @toggle="change(task, { status: task.is_completed ? 'pending' : 'done' })"
        @move="(id, date) => change(task, { plan_date: date })">
        <template #actions>
          <button class="btn btn-quiet" type="button" @click="editor = task">编辑</button>
          <button v-if="task.status !== 'abandoned'" class="btn btn-quiet" type="button" @click="change(task, { status: 'abandoned' })">放弃</button>
          <button v-else class="btn btn-quiet" type="button" @click="change(task, { status: 'pending' })">恢复</button>
          <button class="btn btn-quiet" type="button" @click="removing = task">删除</button>
        </template>
      </TaskRow>
      </template>
    </PagedFeed>
    <p v-if="removing" class="flex flex-wrap items-center gap-2" role="group" aria-label="删除任务确认">
      删除「{{ removing.title }}」？
      <button class="btn btn-quiet" type="button" :disabled="!!busy" @click="remove">确认删除</button>
      <button class="btn btn-quiet" type="button" @click="removing = null">取消</button>
    </p>
  </section>
</template>

<style scoped>
.calendar-day-tasks { display:grid; gap:.4rem; }
.task-feedback { padding:.5rem .75rem; border:1px solid var(--line); border-radius:.5rem; background:var(--surface-alt); }
.task-skeleton { height:3rem; background:var(--surface-alt); border-radius:.5rem; animation:pulse 1s ease-in-out infinite alternate; }
@keyframes pulse { to { opacity:.45; } }
</style>
