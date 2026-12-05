<script setup>
import { computed, nextTick, ref } from 'vue'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { localDate } from '../../lib/dates.js'

const model = defineModel({ default:'' })
const props = defineProps({ annual:Boolean, required:Boolean })
const today = localDate().slice(0,7)
const currentYear = Number(today.slice(0,4))
const year = ref(currentYear), month = ref(''), firstYear = ref(currentYear-2)
const popup = ref(null), trigger = ref(null)
const anchor = ref({})
const label = computed(() => {
  const [yy,mm] = model.value.split('-')
  return !yy ? '全部月份' : props.annual || !mm ? yy+' 年' : yy+' · '+Number(mm)+'月'
})
const mm = value => String(value).padStart(2,'0')

async function open() {
  const [yy,mm] = (model.value || today).split('-')
  year.value = Number(yy)
  month.value = mm ?? ''
  firstYear.value = year.value - 2
  const box = trigger.value.getBoundingClientRect()
  anchor.value = {
    '--picker-left':Math.max(12,Math.min(box.right-344,window.innerWidth-356))+'px',
    '--picker-top':Math.max(12,Math.min(box.bottom+8,window.innerHeight-330))+'px',
  }
  await nextTick()
  popup.value?.showModal()
}
function close() { popup.value?.close(); trigger.value?.focus() }
function apply(wholeYear = false) {
  const preferredMonth = model.value.slice(5) || today.slice(5)
  model.value = props.annual || props.required ? year.value+'-'+(month.value || preferredMonth)
    : wholeYear ? String(year.value) : year.value+'-'+(month.value || preferredMonth)
  close()
}
</script>

<template>
  <button ref="trigger" type="button" class="pill year-month-trigger" :aria-pressed="Boolean(model)"
    :aria-label="'指定年月 · '+label" aria-haspopup="dialog" @click="open">
    <CalendarDays :size="13" aria-hidden="true" /> {{ label }} <ChevronDown :size="13" aria-hidden="true" />
  </button>
  <dialog ref="popup" class="star-sheet year-picker" :style="anchor" aria-label="指定年月"
    @cancel.prevent="close" @click.self="close">
    <div class="month-picker-body">
      <span class="sheet-handle"></span>
      <header class="sheet-heading"><h2>{{ annual?'指定年份':'指定年月' }}</h2><button class="text-button" type="button" @click="apply()">完成</button></header>
      <div class="year-pagination">
        <button class="icon-btn" type="button" aria-label="更早年份" :disabled="firstYear<=1000" @click="firstYear-=4"><ChevronLeft :size="17" /></button>
        <div class="pill-row" aria-label="年份">
          <button v-for="n in 4" :key="firstYear+n" class="pill" type="button" :aria-pressed="year===firstYear+n-1"
            @click="year=firstYear+n-1">{{ firstYear+n-1 }}</button>
        </div>
        <button class="icon-btn" type="button" aria-label="更晚年份" :disabled="firstYear>=9995" @click="firstYear+=4"><ChevronRight :size="17" /></button>
      </div>
      <div v-if="!annual" class="picker-months" aria-label="月份">
        <button v-for="n in 12" :key="n" class="pill" type="button" :aria-pressed="month===mm(n)" @click="month=mm(n)">{{ n }} 月</button>
      </div>
      <footer v-if="!required || annual" class="picker-footer">
        <button class="btn btn-quiet" type="button" @click="apply(true)">全年</button>
        <button v-if="!required" class="text-button" type="button" @click="model=''; close()">清除</button>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
.year-month-trigger { font-variant-numeric:tabular-nums; }
.year-pagination { display:grid; grid-template-columns:32px minmax(0,1fr) 32px; gap:4px; margin-bottom:10px; }
.year-pagination .icon-btn { width:32px; min-height:40px; }
.year-pagination .pill-row .pill { flex:1 0 auto; padding-inline:6px; }
.picker-months { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; }
.picker-months .pill { min-height:44px; border-radius:10px; }
.picker-footer { display:flex; justify-content:space-between; margin-top:12px; }
.picker-footer button { min-height:40px; min-width:60px; }
@media(min-width:700px) {
  .year-picker { width:344px; inset:var(--picker-top) auto auto var(--picker-left); margin:0; }
}
</style>
