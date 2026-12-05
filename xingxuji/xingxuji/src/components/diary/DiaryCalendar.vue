<script setup>
import { computed, nextTick, ref } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { diaryCalendarDays } from '../../lib/diary.js'
import { localDate, parseDate } from '../../lib/dates.js'
import YearMonthPicker from '../records/YearMonthPicker.vue'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import { fetchDiaryDay } from '../../repository/index.ts'

const props = defineProps({ month: { type: String, required: true }, today: { type: String, required: true },
  dates: { type: Array, required: true }, streak: Number })
const emit = defineEmits(['month','today','edit','view'])
const cells = computed(() => diaryCalendarDays(props.month))
const marked = computed(() => new Set(props.dates))
const picking = ref(false), pickedDate = ref(''), pickedFields = ref(null)
const preview = ref(null), previewDialog = ref(null)
const yearMonth = computed({ get:()=>props.month.slice(0,7), set:month=>emit('month',month+'-01') })
let request = 0
const consecutive = date => marked.value.has(date) && [-1,1].some(offset => {
  const adjacent = parseDate(date)
  adjacent.setUTCDate(adjacent.getUTCDate() + offset)
  return marked.value.has(localDate(adjacent))
})
const weekdays = ['一','二','三','四','五','六','日']

function changeMonth(amount) {
  const date = parseDate(props.month)
  date.setUTCMonth(date.getUTCMonth() + amount)
  emit('month', localDate(date))
}
async function chooseDay(date) {
  if (!marked.value.has(date)) { emit('edit',date); return }
  const current = ++request
  preview.value = { date, loading:true }
  await nextTick()
  if (!previewDialog.value.open) previewDialog.value.showModal()
  try {
    const row = await fetchDiaryDay(date)
    if (current===request) preview.value = {date,row}
  } catch (error) {
    if (current===request) preview.value={date,error:error.message}
  }
}
function closePreview() { request++; previewDialog.value?.close(); preview.value=null }
function openPreview(action) {
  const date = preview.value?.date
  closePreview()
  if (date) emit(action,date)
}
</script>

<template>
  <section class="panel diary-calendar overflow-hidden min-w-0" aria-label="朝夕簿日历">
    <header class="diary-calendar-header">
      <button type="button" class="btn btn-quiet diary-touch" aria-label="上个月" @click="changeMonth(-1)"><ChevronLeft :size="18" /></button>
      <YearMonthPicker v-model="yearMonth" required />
      <button type="button" class="btn btn-quiet diary-touch" aria-label="下个月" @click="changeMonth(1)"><ChevronRight :size="18" /></button>
    </header>
    <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
      <p class="muted tabular-nums">{{ month.slice(0,7) === today.slice(0,7) ? '本月' : '所选月' }}已写 {{ dates.length }} 篇 · 连续 {{ streak ?? 0 }} 天</p>
      <button class="text-button" type="button" @click="emit('today')">回到今天</button>
      <button class="btn btn-quiet" type="button" :aria-expanded="picking" @click="picking = !picking">按日期写日记</button>
    </div>
    <form v-if="picking" class="grid gap-2 mb-3" @submit.prevent="pickedDate && emit('edit',pickedDate,pickedFields)">
      <DatePickerWithCalendar v-model="pickedDate" v-model:details="pickedFields" label="日记日期" required />
      <button class="btn btn-primary w-fit" type="submit" :disabled="!pickedDate">打开日记</button>
    </form>
    <div class="diary-calendar-scroll">
      <div class="diary-calendar-grid tabular-nums">
        <span v-for="weekday in weekdays" :key="weekday" class="diary-calendar-weekday muted">周{{ weekday }}</span>
        <template v-for="cell in cells" :key="cell.date">
          <button v-if="cell.inMonth" type="button" class="diary-calendar-day diary-touch"
            :class="{ 'diary-calendar-today': cell.date === today, 'diary-calendar-run': consecutive(cell.date) }"
            :aria-label="`${cell.date}${marked.has(cell.date) ? ' · 有日记' : ''}`" :aria-current="cell.date === today ? 'date' : undefined"
            @click="chooseDay(cell.date)">
            <span>{{ cell.day }}</span>
            <span v-if="marked.has(cell.date)" class="diary-calendar-dot" aria-hidden="true"></span>
          </button>
          <span v-else class="diary-calendar-day muted" aria-hidden="true">{{ cell.day }}</span>
        </template>
      </div>
    </div>
    <dialog ref="previewDialog" class="star-sheet diary-day-preview" aria-label="日记预览" @cancel.prevent="closePreview">
      <template v-if="preview">
        <span class="sheet-handle"></span>
        <header class="sheet-heading"><h2>{{ preview.date }}</h2><button class="text-button" type="button" @click="closePreview">关闭</button></header>
        <p v-if="preview.loading" role="status" class="muted">正在读取…</p>
        <p v-else-if="preview.error" role="alert" class="status-error">{{ preview.error }}</p>
        <template v-else>
          <strong v-if="preview.row?.title">{{ preview.row.title }}</strong>
          <p v-if="preview.row?.content" class="line-clamp-3 muted">{{ preview.row.content }}</p>
          <div class="flex flex-wrap gap-2 pt-2">
            <button v-if="preview.row" class="btn btn-primary" type="button" @click="openPreview('view')">查看全文</button>
            <button class="btn btn-quiet" type="button" @click="openPreview('edit')">继续编辑</button>
          </div>
        </template>
      </template>
    </dialog>
  </section>
</template>

<style scoped>
.diary-calendar-run { background:var(--accent-soft); }
.diary-calendar-header .btn { width:42px; padding:0; border-radius:50%; }
.diary-day-preview p { overflow-wrap:anywhere; }
</style>
