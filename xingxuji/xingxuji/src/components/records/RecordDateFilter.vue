<script setup>
import { onMounted } from 'vue'
import { useRoute } from 'vue-router'
import YearMonthPicker from './YearMonthPicker.vue'

const route = useRoute()
const cacheKey = `xxj:record-month:${route.name}:${route.params.kind || ''}`
const period = defineModel('period', { default:'month' })
const month = defineModel('month', { default:'' })
const periods = { month:'近一个月', year:'近一年', all:'全部记录' }

function pick(value) {
  period.value = value
  month.value = ''
  try { sessionStorage.removeItem(cacheKey) } catch {}
}

function chooseMonth(value) {
  month.value = value
  period.value = month.value ? 'specific' : 'month'
  try {
    if (value) sessionStorage.setItem(cacheKey,value)
    else sessionStorage.removeItem(cacheKey)
  } catch {}
}
onMounted(() => {
  try {
    const cached = sessionStorage.getItem(cacheKey)
    if (!month.value && /^\d{4}(-(?:0[1-9]|1[0-2]))?$/.test(cached || '')) chooseMonth(cached)
  } catch {}
})
</script>

<template>
  <div class="record-filter" aria-label="按记录日期筛选">
    <div class="record-filter-line">
      <div class="pill-row">
        <button v-for="(label,key) in periods" :key="key" type="button" class="pill"
          :aria-pressed="period===key" @click="pick(key)">{{ label }}</button>
      </div>
      <YearMonthPicker :model-value="month" @update:model-value="chooseMonth" />
    </div>
    <div v-if="$slots.default" class="pill-row record-filter-secondary"><slot /></div>
  </div>
</template>

<style scoped>
.record-filter { display:grid; min-width:0; gap:8px; width:100%; padding:9px; background:var(--surface);
  border:1px solid var(--line); border-radius:14px; container-type:inline-size; }
.record-filter-line { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:6px; align-items:center; }
.record-filter-secondary { width:100%; }
@container(max-width:292px) {
  .record-filter-line { grid-template-columns:minmax(0,1fr); }
  .record-filter-line > :deep(.year-month-trigger) { justify-self:start; }
}
</style>
