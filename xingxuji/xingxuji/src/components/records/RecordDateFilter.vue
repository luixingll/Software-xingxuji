<script setup>
import RecordMonthInput from './RecordMonthInput.vue'

const period = defineModel('period', { default:'month' })
const month = defineModel('month', { default:'' })
const periods = { month:'近一个月', year:'近一年', all:'全部记录' }

function pick(value) {
  period.value = value
  month.value = ''
}

function chooseMonth(value) {
  month.value = value
  period.value = month.value ? 'specific' : 'month'
}
</script>

<template>
  <div class="flex flex-wrap items-end gap-2" aria-label="按记录日期筛选">
    <button v-for="(label,key) in periods" :key="key" type="button" class="btn min-h-11"
      :class="period===key?'btn-primary':'btn-quiet'" :aria-pressed="period===key" @click="pick(key)">{{ label }}</button>
    <RecordMonthInput :model-value="month" @update:model-value="chooseMonth" />
  </div>
</template>
