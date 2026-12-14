<script setup>
import { computed } from 'vue'
import DiaryHighlight from './DiaryHighlight.vue'
import { journalPreview } from '../../lib/diary.js'
const props = defineProps({ text:String, term:String })
const lines = computed(() => journalPreview(props.text))
</script>

<template>
  <span class="journal-preview">
    <template v-for="(line,i) in lines" :key="i">
      <br v-if="i" />
      <template v-for="(part,j) in line" :key="j">
        <b v-if="part.bold"><DiaryHighlight :text="part.text" :term="term" /></b>
        <DiaryHighlight v-else :text="part.text" :term="term" />
      </template>
    </template>
  </span>
</template>

<style scoped>
.journal-preview { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; min-width:0; overflow:hidden; overflow-wrap:anywhere; text-align:start; }
.journal-preview b { font-weight:700; }
.journal-preview :deep(mark) { background:var(--accent-soft); color:var(--accent); }
</style>
