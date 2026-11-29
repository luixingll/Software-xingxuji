<script setup>
import { useFormDraft } from '../../lib/useFormDraft.js'
import { computed, reactive, ref } from 'vue'
import { saveEntry } from '../../repository/index.ts'
import { normalizeHabitWindow } from '../../lib/habits.js'
import { notificationSettings, notifyLoaded } from '../../lib/notifications.js'
import { reminderPreview } from '../../lib/reminderPreview.js'
import { normalizeReminderClock, notifyDay } from '../../../supabase/functions/_shared/notify-rules.js'
import { habitFrequency } from './progress.js'
import CenteredDialog from '../CenteredDialog.vue'
import { habitIcons } from './presentation.js'

const props = defineProps({
  habit: { type: Object, default: null },
  initialTitle: { type: String, default: '' },
})
const emit = defineEmits(['close', 'saved'])
const original = props.habit
const startMinute = original?.check_window_start?.slice(0, 5) ?? ''
const endMinute = original?.check_window_end?.slice(0, 5) ?? ''
const draft = reactive({
  title: original?.title ?? '',
  icon: habitIcons.some(icon => icon.value === original?.payload?.icon) ? original.payload.icon : 'sparkles',
  frequency: original ? habitFrequency(original) : 7,
  start: startMinute,
  end: endMinute,
  notes: original?.notes ?? '',
  reminder: original?.payload?.reminder_enabled !== false,
  remindTime: normalizeReminderClock(original?.payload?.remind_time),
})
const clearDraft = useFormDraft('habit:' + (original?.id ?? 'new'), draft, { version: original?.updated_at })
if (!original && props.initialTitle) draft.title = props.initialTitle
const chosenIcon = computed(() => habitIcons.find(icon => icon.value === draft.icon))
const error = ref('')
const saving = ref(false)
const reminderHint = computed(() => {
  if (!draft.reminder || !notifyLoaded.value) return ''
  const prefs = notificationSettings.value
  if (!prefs.enabled || !prefs.notify_habit) return '在「通知与提醒」开启提醒及「习惯打卡」后生效。'
  const preview = reminderPreview(notifyDay(),draft.remindTime || (draft.start && draft.end ? draft.start : ''),prefs)
  return preview ? `当天仍需打卡时，${preview}` : ''
})

async function save() {
  if (saving.value) return
  error.value = ''
  if (!draft.title.trim()) {
    error.value = '请输入习惯名称。'
    return
  }
  saving.value = true
  try {
    const window = normalizeHabitWindow(
      draft.start === startMinute ? original?.check_window_start : draft.start,
      draft.end === endMinute ? original?.check_window_end : draft.end,
    )
    const entry = await saveEntry({
      ...(original ? { id: original.id } : {}),
      kind: 'habit',
      expectedUpdatedAt: original?.updated_at,
      title: draft.title.trim(),
      notes: draft.notes.trim(),
      ...window,
      payload: {
        ...original?.payload,
        frequency: draft.frequency,
        icon: draft.icon,
        reminder_enabled: draft.reminder,
        remind_time: draft.remindTime || null,
      },
    })
    clearDraft()
    emit('saved', entry)
  } catch (failure) {
    error.value = failure.message
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <CenteredDialog :title="original ? '编辑习惯' : '新增习惯'" :busy="saving" @close="emit('close')">
    <form @submit.prevent="save">
      <label class="field">
        习惯名称
        <input v-model="draft.title" maxlength="160" placeholder="例如：睡前阅读15分" required autofocus :disabled="saving" />
      </label>
      <div class="habit-form-grid">
        <label class="field habit-icon-field">
          图标
          <component :is="chosenIcon.component" :size="18" aria-hidden="true" />
          <select v-model="draft.icon" :disabled="saving">
            <option v-for="icon in habitIcons" :key="icon.value" :value="icon.value">{{ icon.label }}</option>
          </select>
        </label>
        <label class="field">
          打卡频次
          <select v-model.number="draft.frequency" :disabled="saving">
            <option :value="7">每日</option>
            <option v-for="frequency in 6" :key="frequency" :value="frequency">每周 {{ frequency }} 天</option>
          </select>
        </label>
      </div>
      <fieldset class="habit-window">
        <legend>打卡时间段</legend>
        <div class="habit-form-grid">
          <label class="field">开始 <input v-model="draft.start" type="time" :disabled="saving" /></label>
          <label class="field">结束 <input v-model="draft.end" type="time" :disabled="saving" /></label>
        </div>
        <p class="muted">按北京时间判断，仅限同一天。留空为普通打卡。</p>
      </fieldset>
      <label class="field">
        备注
        <textarea v-model="draft.notes" maxlength="200" rows="2" :disabled="saving"></textarea>
      </label>
      <label class="habit-reminder">
        <input v-model="draft.reminder" type="checkbox" role="switch" :disabled="saving" />
        <span>启用提醒</span>
      </label>
      <label class="field">提醒时间（选填）
        <input v-model="draft.remindTime" type="time" step="60" :disabled="saving || !draft.reminder" />
        <small class="muted">按所填时间提醒，留空时使用打卡窗口的开始时间或默认提醒时间。</small>
        <small v-if="reminderHint" class="muted" role="status">{{ reminderHint }}</small>
      </label>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <footer class="centered-dialog-actions">
        <button class="btn btn-quiet" type="button" :disabled="saving" @click="emit('close')">取消</button>
        <button class="btn btn-primary" type="submit" :disabled="saving">{{ saving ? '保存中…' : '保存习惯' }}</button>
      </footer>
    </form>
  </CenteredDialog>
</template>

<style scoped>
.habit-form-grid { display: grid; gap: 10px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.habit-icon-field { position: relative; }
.habit-icon-field svg { position: absolute; bottom: 11px; left: 9px; color: var(--accent); pointer-events: none; }
.habit-icon-field select { padding-left: 32px; }
.habit-window { min-width: 0; border: 1px solid var(--line); border-radius: 9px; padding: 7px 9px 9px; }
.habit-window legend { padding-inline: 4px; font-weight: 700; font-size: .85rem; }
.habit-window .field { font-size: .78rem; font-weight: 500; }
.habit-window p { margin-top: 5px; font-size: .78rem; }
.habit-reminder { display: flex; align-items: center; gap: 7px; font-size: .85rem; font-weight: 650; }
</style>
