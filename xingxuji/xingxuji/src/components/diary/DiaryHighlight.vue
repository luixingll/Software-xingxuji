<script setup>
import { computed } from 'vue'
import { searchParts } from '../../lib/diary.js'

const props = defineProps({ text: { type: String, required: true }, term: { type: String, default: '' } })
const parts = computed(() => searchParts(props.text, props.term))
</script>

<template>
  <template v-for="(part, index) in parts" :key="index">
    <mark v-if="part.match" class="diary-match">{{ part.text }}</mark><template v-else>{{ part.text }}</template>
  </template>
</template>
