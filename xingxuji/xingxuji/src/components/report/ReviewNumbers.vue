<script setup>
import { computed } from 'vue'
import { cards, dash } from './presentation.js'
const props = defineProps({ report: Object, previous: Object, annual: Boolean })
const numbers = computed(() => cards(props.report, props.previous, props.annual))
</script>

<template>
  <div class="review-numbers">
    <section v-for="[label,number,detail] in numbers" :key="label" class="panel review-number" :class="{ 'review-empty': number === dash }">
      <h3>{{ label }}</h3><strong>{{ number }}</strong><small v-if="number !== dash && detail">{{ detail }}</small>
    </section>
  </div>
</template>
