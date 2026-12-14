<script setup>
import { computed } from 'vue'
import { diaryMarkdown, markdownInline } from '../lib/diary.js'
const props = defineProps({ content:{type:String,default:''} })
const blocks = computed(()=>diaryMarkdown(props.content))
</script>

<template>
  <div class="journal-text">
    <template v-for="(block,index) in blocks" :key="index">
      <hr v-if="block.type==='hr'" />
      <component :is="block.type" v-else-if="block.type==='h4'||block.type==='p'||block.type==='blockquote'">
        <template v-for="(part,i) in markdownInline(block.lines.join('\n'))" :key="i"><strong v-if="part.bold">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template>
      </component>
      <component :is="block.type" v-else>
        <li v-for="(line,i) in block.lines" :key="i"><template v-for="(part,j) in markdownInline(line)" :key="j"><strong v-if="part.bold">{{ part.text }}</strong><template v-else>{{ part.text }}</template></template></li>
      </component>
    </template>
  </div>
</template>

<style scoped>
.journal-text { display:grid; gap:14px; min-width:0; max-width:680px; font-size:16px; line-height:1.8; overflow-wrap:anywhere; }
.journal-text h4 { font-weight:700; }
.journal-text p,.journal-text blockquote { white-space:pre-wrap; }
.journal-text blockquote { padding:7px 12px; border-inline-start:3px solid var(--accent); background:var(--surface-alt); }
.journal-text :is(ul,ol) { padding-inline-start:22px; }
.journal-text ul { list-style:disc; }
.journal-text ol { list-style:decimal; }
.journal-text hr { border:0; border-top:1px solid var(--line); }
</style>
