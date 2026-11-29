<script setup>
const period = defineModel('period', { default:'month' })
const month = defineModel('month', { default:'' })
const periods = { month:'近一个月', year:'近一年', all:'全部记录' }

function pick(value) {
  period.value = value
  month.value = ''
}

function chooseMonth(event) {
  month.value = event.target.value
  period.value = month.value ? 'specific' : 'month'
}
</script>

<template>
  <div class="flex flex-wrap items-end gap-2" aria-label="按记录日期筛选">
    <button v-for="(label,key) in periods" :key="key" type="button" class="btn min-h-11"
      :class="period===key?'btn-primary':'btn-quiet'" :aria-pressed="period===key" @click="pick(key)">{{ label }}</button>
    <label class="grid gap-1 text-sm muted">指定年月
      <input type="month" :value="month" class="field min-h-11" @change="chooseMonth" />
    </label>
  </div>
</template>
