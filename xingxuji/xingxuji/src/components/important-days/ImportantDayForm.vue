<script setup>
import { useFormDraft } from '../../lib/useFormDraft.js'
import { computed, onMounted, reactive, ref } from 'vue'
import { X } from 'lucide-vue-next'
import { saveEntry } from '../../repository/index.ts'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import { dateFields } from '../../utils/chinadate.js'
import { allowedImportantDayDate, importantDayCustomTypeLimit, importantDayDateBounds, importantDayTypes,
  normalizeImportantDayCustomType } from '../../lib/importantDays.js'

const props = defineProps({ entry: { type: Object, default: null }, today: { type: String, required: true } })
const emit = defineEmits(['close', 'saved'])
const draft = reactive({
  title: props.entry?.title ?? '', mode: props.entry?.mode ?? 'countdown',
  date: props.entry?.end_date ?? props.today, type: props.entry?.type ?? 'other',
  customType: normalizeImportantDayCustomType(props.entry?.payload?.custom_type),
  yearly: !props.entry || props.entry.mode !== 'countup' && props.entry.repeat_type === 'yearly', notes: props.entry?.notes ?? '',
  calendar: props.entry?.payload?.calendar_date ?? null,
})
const clearDraft = useFormDraft('important-day:' + (props.entry?.id ?? 'new'), draft, { version: props.entry?.updated_at })
const error = ref('')
const saving = ref(false)
const dialog = ref(null)
const bounds = computed(() => draft.yearly ? {} : importantDayDateBounds(draft.mode, props.today))
const showOriginalDate = computed(() => props.entry && draft.mode === props.entry.mode && draft.date === props.entry.end_date
  && !allowedImportantDayDate(draft.date, draft.mode, props.today))
const repeatHint = computed(() => !draft.yearly && ['birthday', 'friend_birthday', 'anniversary'].includes(draft.type))

onMounted(() => dialog.value.showModal())

function switchMode(mode) {
  if (draft.mode === mode) return
  draft.mode = mode
  if (mode === 'countup') draft.yearly = false
  if (!draft.yearly && !allowedImportantDayDate(draft.date, mode, props.today)) {
    draft.calendar = null
    draft.date = props.today
  }
  error.value = ''
}

function close() { if (!saving.value) emit('close') }

async function submit() {
  if (saving.value) return
  const title = draft.title.trim()
  if (!title) { error.value = '请填写日子名称。'; return }
  const date = dateFields(draft.date, draft.calendar, draft.yearly ? 'yearly' : 'once')
  if (!draft.date || !date || !draft.yearly && !showOriginalDate.value && !allowedImportantDayDate(draft.date, draft.mode, props.today)) {
    error.value = draft.mode === 'countup' ? '请选择今天或过去的日期。' : '请选择今天或未来的日期。'
    return
  }
  saving.value = true
  error.value = ''
  try {
    const payload = { ...props.entry?.payload, calendar_date: date }
    const customType = draft.type === 'other' ? normalizeImportantDayCustomType(draft.customType) : ''
    if (customType) payload.custom_type = customType
    else delete payload.custom_type
    await saveEntry({ id: props.entry?.id, expectedUpdatedAt: props.entry?.updated_at, kind: 'countdown', title, mode: draft.mode, end_date: date.solar_date,
      type: draft.type, repeat_type: draft.mode === 'countdown' && draft.yearly ? 'yearly' : 'none', notes: draft.notes.trim(), payload })
    clearDraft()
    emit('saved', Boolean(props.entry))
  } catch (cause) { error.value = cause.message }
  finally { saving.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="panel important-day-form" aria-labelledby="important-day-form-title" @cancel.prevent="close">
    <form class="grid gap-3" @submit.prevent="submit">
      <header class="flex items-center justify-between gap-2">
        <h3 id="important-day-form-title">{{ entry ? '编辑重要日' : '添加重要日' }}</h3>
        <button class="btn btn-quiet day-touch" type="button" aria-label="关闭表单" :disabled="saving" @click="close"><X :size="17" /></button>
      </header>
      <label class="grid gap-1">日子名称<input v-model="draft.title" class="field" maxlength="160" required autofocus /></label>
      <fieldset class="day-mode">
        <legend>模式</legend>
        <label><input type="radio" name="important-day-mode" :checked="draft.mode === 'countdown'" @change="switchMode('countdown')" /> 还有多久到</label>
        <label><input type="radio" name="important-day-mode" :checked="draft.mode === 'countup'" @change="switchMode('countup')" /> 已经走了多久</label>
      </fieldset>
      <DatePickerWithCalendar v-model="draft.date" v-model:details="draft.calendar"
        :label="draft.mode === 'countup' ? '起算日期' : '日期'" :today="today" :yearly="draft.yearly"
        month-day v-bind="showOriginalDate ? {} : bounds" required />
      <label class="grid gap-1">类型<select v-model="draft.type" class="field">
        <option v-for="(label, value) in importantDayTypes" :key="value" :value="value">{{ label }}</option>
      </select></label>
      <label v-if="draft.type === 'other'" class="grid gap-1">自定义类型（选填）
        <input v-model="draft.customType" class="field" :maxlength="importantDayCustomTypeLimit" placeholder="例如：课程发布、入职" />
      </label>
      <label v-if="draft.mode === 'countdown'" class="day-switch"><input v-model="draft.yearly" type="checkbox" role="switch" /> 每年重复</label>
      <p v-if="repeatHint" class="muted text-sm">{{ draft.mode === 'countup'
        ? '这一日期只需记录一次，之后会持续累计。' : '当前仅记录一次。每年都想记得这个日子时，可以开启「每年重复」。' }}</p>
      <label class="grid gap-1">备注<textarea v-model="draft.notes" class="field" rows="2" maxlength="2000"></textarea></label>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <button class="btn btn-quiet day-touch" type="button" :disabled="saving" @click="close">取消</button>
        <button class="btn btn-primary day-touch" type="submit" :disabled="saving">{{ saving ? '正在保存…' : '保存重要日' }}</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.important-day-form { width: min(33rem, calc(100% - 1.5rem)); max-height: calc(100dvh - 1.5rem); margin: auto; padding: 1rem; color: var(--text); }
.important-day-form::backdrop { background: rgb(25 20 33 / 52%); }
h3 { font-size: 1.1rem; font-weight: 700; }
.field { width: 100%; min-width: 0; }
.day-mode { display: flex; flex-wrap: wrap; gap: .45rem .9rem; padding: .35rem .6rem; border: 1px solid var(--line); border-radius: .5rem; }
.day-mode label, .day-switch { min-height: 2.75rem; display: flex; align-items: center; gap: .3rem; }
input[type='checkbox'], input[type='radio'] { accent-color: var(--accent); }
.day-touch { min-height: 44px; min-width: 44px; }
</style>
