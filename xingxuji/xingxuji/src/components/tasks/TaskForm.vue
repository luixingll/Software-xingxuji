<script setup>
import { useFormDraft } from '../../lib/useFormDraft.js'
import { computed, reactive, ref, watch } from 'vue'
import { saveTask } from '../../repository/index.ts'
import { priorities } from '../../lib/taskRecords.js'
import { notificationSettings, notifyLoaded } from '../../lib/notifications.js'
import { reminderPreview } from '../../lib/reminderPreview.js'
import { normalizeReminderClock } from '../../../supabase/functions/_shared/notify-rules.js'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'

const props = defineProps({ date: { type: String, required: true }, task: Object })
const emit = defineEmits(['saved', 'cancel'])
const draft = reactive({ title: '', subject: '', priority: 'normal', note: '', remind_time: normalizeReminderClock(props.task?.remind_time), plan_date: props.date,
  ...Object.fromEntries(['title','subject','priority','note','plan_date','calendar_date'].flatMap(key =>
    props.task && key in props.task ? [[key, props.task[key]]] : [])) })
const clearDraft = useFormDraft('task:' + (props.task?.id ?? props.date), draft, { version: props.task?.updated_at })
const error = ref('')
const busy = ref(false)
const reminderHint = computed(() => {
  if (!notifyLoaded.value) return ''
  const prefs = notificationSettings.value
  if (!prefs.enabled || !prefs.notify_todo) return '在「通知与提醒」开启提醒及「今日待办」后生效。'
  return reminderPreview(draft.plan_date,draft.remind_time,prefs)
})
watch(() => props.date, date => { draft.plan_date = date })

async function submit() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const task = await saveTask({ ...draft, plan_date: draft.plan_date || null, id: props.task?.id, expectedUpdatedAt: props.task?.updated_at, title: draft.title.trim(), subject: draft.subject.trim(), note: draft.note.trim() })
    clearDraft()
    emit('saved', task)
  } catch (cause) { error.value = cause.message }
  finally { busy.value = false }
}
</script>

<template>
  <form class="task-form grid gap-3 rounded-lg p-3" aria-label="添加待办任务" @submit.prevent="submit">
    <label class="grid gap-1">任务名称<input v-model="draft.title" class="field" required maxlength="160" /></label>
    <div class="grid gap-3 sm:grid-cols-2">
      <label class="grid gap-1">科目<input v-model="draft.subject" class="field" maxlength="40" /></label>
      <label class="grid gap-1">优先级<select v-model="draft.priority" class="field"><option v-for="(label, key) in priorities" :key="key" :value="key">{{ label }}</option></select></label>
    </div>
    <DatePickerWithCalendar v-model="draft.plan_date" v-model:details="draft.calendar_date" label="计划日期（选填）" />
    <label class="field">提醒时间（选填）<input v-model="draft.remind_time" type="time" step="60" />
      <small class="muted">按所填时间提醒，留空时使用默认提醒时间。</small>
      <small v-if="reminderHint" class="muted" role="status">{{ reminderHint }}</small>
    </label>
    <label class="grid gap-1">备注<textarea v-model="draft.note" class="field" rows="2" maxlength="2000"></textarea></label>
    <p v-if="error" class="status-error" role="alert">{{ error }}</p>
    <div class="flex flex-wrap gap-2">
      <button class="btn btn-primary" type="submit" :disabled="busy">{{ busy ? '保存中…' : '保存任务' }}</button>
      <button class="btn btn-quiet" type="button" :disabled="busy" @click="$emit('cancel')">取消</button>
    </div>
  </form>
</template>

<style scoped>
.task-form { background: var(--surface-alt); font-size: .85rem; min-width: 0; }
.task-form label, .task-form .field { min-width: 0; }
.task-form .field { width: 100%; }
</style>
