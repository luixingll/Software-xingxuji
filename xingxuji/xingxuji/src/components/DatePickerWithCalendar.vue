<script setup>
import { computed, ref, watch } from 'vue'
import { localDate } from '../lib/dates.js'
import { dateFields, leapMonth, lunarDayLabel, lunarDays, lunarMonthLabel, toLunar } from '../utils/chinadate.js'

const value = defineModel({ type: String, default: '' })
const details = defineModel('details', { type: Object, default: null })
const props = defineProps({
  label: String, required: Boolean, disabled: Boolean, min: String, max: String,
  yearly: Boolean, monthDay: Boolean, monthOnly: Boolean, today: { type: String, default: () => localDate() },
})
const type = ref('solar'), solar = ref(''), lunarYear = ref(''), lunarMonth = ref(''), lunarDay = ref('')
const leapOnly = ref(false), short = ref(false), monthDay = ref('')
const range = n => Array.from({ length: n }, (_, i) => i + 1)
let last = null, lastDetails = null

function fillLunar(date, metadata) {
  const lunar = metadata?.date_type === 'lunar'
    ? { lunarYear: metadata.lunar_year, lunarMonth: metadata.lunar_month, lunarDay: metadata.lunar_day, isLeap: metadata.lunar_is_leap }
    : toLunar(date)
  lunarYear.value = lunar?.lunarYear ?? ''
  lunarMonth.value = lunar ? lunar.lunarMonth * (lunar.isLeap ? -1 : 1) : ''
  lunarDay.value = lunar?.lunarDay ?? ''
  leapOnly.value = Boolean(metadata?.leap_only)
}

watch([value, details], ([date, metadata]) => {
  if (date === last && JSON.stringify(metadata) === lastDetails) return
  const matchingMetadata = metadata?.solar_date === date ? metadata : null
  type.value = matchingMetadata?.date_type === 'lunar' ? 'lunar' : 'solar'
  solar.value = date ?? ''
  short.value = Boolean(matchingMetadata?.month_day_only)
  monthDay.value = solar.value.slice(5)
  fillLunar(solar.value, matchingMetadata)
}, { immediate: true })

const leap = computed(() => lunarYear.value ? leapMonth(lunarYear.value) : 0)
const years = computed(() => {
  const year = lunarYear.value || Number(props.today.slice(0, 4))
  const start = Math.min(1900, year), end = Math.max(2100, year)
  return range(end - start + 1).map(number => start + number - 1)
})
const months = computed(() => [...range(12), ...(leap.value ? [-leap.value] : []),
  ...(lunarMonth.value < 0 && -lunarMonth.value !== leap.value ? [lunarMonth.value] : [])])
const maxDay = computed(() => lunarYear.value && lunarMonth.value
  ? lunarDays(lunarYear.value, lunarMonth.value) || lunarDays(lunarYear.value, Math.abs(lunarMonth.value))
  : 0)
const fields = computed(() => {
  const repeatType = props.yearly ? 'yearly' : 'once'
  if (type.value === 'solar') {
    return short.value
      ? dateFields(`2000-${monthDay.value}`, { month_day_only: true }, repeatType)
      : dateFields(solar.value, null, repeatType)
  }
  return dateFields('', { date_type: 'lunar', lunar_year: lunarYear.value, lunar_month: Math.abs(lunarMonth.value),
    lunar_day: lunarDay.value, lunar_is_leap: Number(lunarMonth.value < 0),
    leap_only: props.yearly && lunarMonth.value < 0 && leapOnly.value }, repeatType)
})
const boundsValid = computed(() => !fields.value || fields.value.month_day_only ||
  (!props.min || fields.value.solar_date >= props.min) && (!props.max || fields.value.solar_date <= props.max))

function publish() {
  const record = fields.value
  last = boundsValid.value ? record?.solar_date ?? '' : ''
  lastDetails = JSON.stringify(record)
  details.value = record
  value.value = last
}
function changeCalendar(calendar) {
  if (type.value === calendar) return
  type.value = calendar
  publish()
}
function syncFromSolar() {
  fillLunar(fields.value?.solar_date)
  publish()
}
function changeSolar(event) {
  const date = event.target.value
  solar.value = props.monthOnly && date ? date + '-01' : date
  monthDay.value = solar.value.slice(5)
  syncFromSolar()
}
function syncFromLunar() {
  solar.value = fields.value?.solar_date ?? ''
  monthDay.value = solar.value.slice(5)
  short.value = false
  publish()
}
function changeMonth() {
  if (lunarDay.value && maxDay.value) lunarDay.value = Math.min(lunarDay.value, maxDay.value)
  syncFromLunar()
}
function clearDate() {
  type.value = 'solar'
  short.value = false
  solar.value = ''
  monthDay.value = ''
  syncFromSolar()
}
watch(() => props.yearly, yearly => {
  if (!yearly && short.value) {
    short.value = false
    if (type.value === 'solar') {
      syncFromSolar()
      return
    }
  }
  if (type.value === 'lunar') syncFromLunar()
  else publish()
})
</script>

<template>
  <fieldset class="china-date" :disabled="disabled">
    <legend v-if="label">{{ label }}</legend>
    <div class="calendar-pills" aria-label="日期历法">
      <button v-for="[key, title] in [['solar','公历'], ['lunar','农历']]" :key="key" type="button" class="btn btn-quiet"
        :aria-pressed="type === key" @click="changeCalendar(key)">{{ title }}</button>
    </div>
    <template v-if="type === 'solar'">
      <label v-if="props.monthDay && props.yearly" class="date-choice"><input v-model="short" type="checkbox" @change="syncFromSolar" />只填月日</label>
      <input v-if="short" v-model="monthDay" aria-label="公历月日" class="field" placeholder="MM-DD" pattern="[0-9]{2}-[0-9]{2}"
        maxlength="5" :required="required" @input="syncFromSolar" />
      <input v-else-if="monthOnly" :value="solar.slice(0,7)" :aria-label="label || '公历月份'" class="field" type="month"
        :required="required" @input="changeSolar" />
      <input v-else :value="solar" :aria-label="label || '公历日期'" class="field" type="date" :min="min" :max="max" :required="required" @input="changeSolar" />
    </template>
    <template v-else>
      <div class="lunar-fields">
        <select v-model.number="lunarYear" class="field" aria-label="农历年" :required="required" @change="changeMonth">
          <option value="" disabled>年份</option>
          <option v-for="year in years" :key="year" :value="year">{{ year }}年</option>
        </select>
        <select v-model.number="lunarMonth" class="field" aria-label="农历月" :required="required" :disabled="!lunarYear" @change="changeMonth">
          <option value="" disabled>月份</option>
          <option v-for="month in months" :key="month" :value="month">{{ lunarMonthLabel(month) }}</option>
        </select>
        <select v-model.number="lunarDay" class="field" aria-label="农历日" :required="required" :disabled="!maxDay" @change="syncFromLunar">
          <option value="" disabled>日期</option>
          <option v-for="day in range(maxDay)" :key="day" :value="day">{{ lunarDayLabel(day) }}</option>
        </select>
      </div>
      <label v-if="lunarMonth < 0 && yearly" class="date-choice">
        <input v-model="leapOnly" type="checkbox" @change="syncFromLunar" />仅在闰月年份
      </label>
      <button v-if="!required" type="button" class="btn btn-quiet w-fit" @click="clearDate">清除日期</button>
    </template>
    <p v-if="!boundsValid || type === 'lunar' && lunarYear && lunarMonth && lunarDay && !fields
      || type === 'solar' && short && monthDay.length === 5 && !fields" class="status-error" role="alert">请选择有效且在允许范围内的日期。</p>
  </fieldset>
</template>

<style scoped>
.china-date { display:grid; gap:.35rem; min-width:0; }
.china-date legend { font-size:.85rem; }
.calendar-pills,.lunar-fields { display:flex; flex-wrap:wrap; gap:.35rem; }
.calendar-pills .btn { border-radius:999px; min-height:34px; }
.calendar-pills [aria-pressed=true] { background:var(--accent-soft); color:var(--accent); }
.lunar-fields .field { width:auto; flex:1; min-width:4rem; }
.date-choice { display:flex; align-items:center; gap:.35rem; }
</style>
