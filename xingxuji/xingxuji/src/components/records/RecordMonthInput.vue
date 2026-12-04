<script setup>
const month = defineModel({ default: '' })
defineProps({ required: Boolean })

function choose(event) {
  const input = event.target
  if (input.validity.valid) month.value = input.value
  else input.value = month.value
}
</script>

<template>
  <label class="grid gap-1 text-sm muted">指定年月
    <input type="month" class="field min-h-11" :value="month" :required="required"
      pattern="[0-9]{4}-(0[1-9]|1[0-2])" placeholder="YYYY-MM" @change="choose" />
  </label>
</template>
