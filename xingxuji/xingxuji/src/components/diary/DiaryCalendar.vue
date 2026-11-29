<script setup>
import { computed } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { diaryCalendarDays } from '../../lib/diary.js'
import { localDate, parseDate } from '../../lib/dates.js'
import MonthJump from '../MonthJump.vue'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import { ref } from 'vue'

const props = defineProps({ month: { type: String, required: true }, today: { type: String, required: true },
  dates: { type: Array, required: true }, streak: Number })
const emit = defineEmits(['month','today','edit'])
const cells = computed(() => diaryCalendarDays(props.month))
const marked = computed(() => new Set(props.dates))
const picking = ref(false), pickedDate = ref(''), pickedFields = ref(null)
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
</script>

<template>
  <section class="panel diary-calendar overflow-hidden min-w-0" aria-label="朝夕簿日历">
    <header class="diary-calendar-header">
      <button type="button" class="btn btn-quiet diary-touch" aria-label="上个月" @click="changeMonth(-1)"><ChevronLeft :size="18" /></button>
      <MonthJump :month="month" :today="today" @month="emit('month',$event)" @today="emit('today')" />
      <button type="button" class="btn btn-quiet diary-touch" aria-label="下个月" @click="changeMonth(1)"><ChevronRight :size="18" /></button>
    </header>
    <div class="flex flex-wrap items-center justify-between gap-2 mb-2">
      <p class="muted tabular-nums">{{ month.slice(0,7) === today.slice(0,7) ? '本月' : '所选月' }}已写 {{ dates.length }} 篇 · 连续 {{ streak ?? 0 }} 天</p>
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
            @click="emit('edit', cell.date)">
            <span>{{ cell.day }}</span>
            <span v-if="marked.has(cell.date)" class="diary-calendar-dot" aria-hidden="true"></span>
          </button>
          <span v-else class="diary-calendar-day muted" aria-hidden="true">{{ cell.day }}</span>
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
.diary-calendar-run { background:var(--accent-soft); }
</style>
