<script setup>
import { Check, GripVertical } from 'lucide-vue-next'
import { formatAccountDuration } from '../../repository/index.ts'
import { priorities, taskIsComplete, taskState, TASK_DRAG_TYPE } from '../../lib/taskRecords.js'
import { formatDate } from '../../utils/chinadate.js'

const props = defineProps({ task: { type: Object, required: true }, busy: Boolean, movable: Boolean, calendar: Boolean, as: { type: String, default: 'li' }, today: String })
const emit = defineEmits(['toggle', 'move'])
let touchTarget

function drag(event) {
  event.dataTransfer.setData(TASK_DRAG_TYPE, props.task.id)
  event.dataTransfer.effectAllowed = 'move'
}

function touchStart(event) {
  if (event.pointerType === 'mouse' || props.busy) return
  touchTarget = null
  event.currentTarget.setPointerCapture(event.pointerId)
}

function touchMove(event) {
  if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
  touchTarget = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-task-date]')?.dataset.taskDate
}

function touchEnd(event) {
  if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
  touchMove(event)
  if (touchTarget && touchTarget !== props.task.plan_date) emit('move', props.task.id, touchTarget)
  touchTarget = null
}

</script>

<template>
  <component :is="as" class="task-item">
    <div class="task-main">
      <button v-if="!task.is_archived && task.status !== 'abandoned'" class="task-check" type="button" :aria-pressed="taskIsComplete(task)" :disabled="busy"
        :aria-label="`${taskIsComplete(task) ? '设为待完成' : '完成任务'} · ${task.title}`" @click="$emit('toggle', task)">
        <Check v-if="taskIsComplete(task)" :size="15" aria-hidden="true" />
      </button>
      <div class="task-name">
        <strong :class="{ 'task-done': taskIsComplete(task) }">{{ task.title }}</strong>
        <div class="task-meta muted">
          <time v-if="!calendar && task.plan_date" :datetime="task.plan_date">{{ task.calendar_date?.date_type === 'lunar' ? formatDate(task.calendar_date) : task.plan_date }}</time>
          <span v-else-if="!calendar">未安排日期</span>
          <span v-else>{{ taskState(task) }}</span>
          <span v-if="task.subject">{{ task.subject }}</span>
          <span :class="{ 'task-high': task.priority === 'high' }">{{ priorities[task.priority] }}优先级</span>
          <span class="tabular-nums">累计专注 {{ formatAccountDuration(task.focus_sec ?? 0) }}</span>
        </div>
        <p v-if="task.note" class="muted task-note">{{ task.note }}</p>
      </div>
      <span v-if="movable" class="task-grip muted" :draggable="!busy" title="拖到日历上的日期"
        aria-hidden="true" @dragstart="drag" @pointerdown="touchStart" @pointermove="touchMove" @pointerup="touchEnd" @pointercancel="touchTarget = null">
        <GripVertical :size="19" />
      </span>
    </div>
    <div v-if="$slots.actions" class="task-actions">
      <slot name="actions" />
    </div>
  </component>
</template>

<style scoped>
.task-item { min-width: 0; padding: .55rem 0; border-bottom: 1px solid var(--line); }
.task-main, .task-actions, .task-meta { display: flex; align-items: flex-start; gap: .5rem; }
.task-actions { flex-wrap: wrap; align-items: center; margin: .25rem 0 0 1.75rem; }
.task-name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: .88rem; }
.task-meta { flex-wrap: wrap; font-size: .75rem; }
.task-note { margin: .2rem 0 0; white-space: pre-wrap; font-size: .78rem; }
.task-check { border: 1px solid var(--line); width: 1.5rem; aspect-ratio: 1; display: grid; place-items: center; flex: 0 0 auto; border-radius: 50%; }
.task-check[aria-pressed='true'] { background: var(--accent-soft); color: var(--accent); animation: check-in .2s ease-out; }
@keyframes check-in { 50% { transform:scale(1.15); } }
@media (prefers-reduced-motion: reduce) { .task-check { animation:none !important; } }
.task-done { color: var(--muted); text-decoration: line-through; }
.task-high { color: var(--accent); font-weight: 650; }
.task-grip { touch-action: none; cursor: grab; padding: .25rem; }
</style>
