<script setup>
import { Bold, List, Minus, Quote } from 'lucide-vue-next'
const props = defineProps({ input:Object, disabled:Boolean })
const tools = [
  { name:'加粗', icon:Bold, format:value=>`**${value || '加粗文字'}**` },
  { name:'引用', icon:Quote, format:value=>'\n> '+(value || '引用文字').replace(/\n/g,'\n> ')+'\n' },
  { name:'列表', icon:List, format:value=>'\n- '+(value || '列表条目').replace(/\n/g,'\n- ')+'\n' },
  { name:'分割线', icon:Minus, format:()=>'\n\n---\n\n' },
]
function apply(tool) {
  const input = props.input
  if (!input || props.disabled) return
  const { selectionStart:start, selectionEnd:end, value, maxLength } = input
  const replacement = tool.format(value.slice(start,end))
  if (maxLength >= 0 && value.length - (end-start) + replacement.length > maxLength) return
  input.setRangeText(replacement,start,end,'end')
  input.dispatchEvent(new Event('input',{bubbles:true}))
  input.focus()
}
</script>

<template>
  <div class="journal-toolbar" role="group" aria-label="正文格式">
    <button v-for="tool in tools" :key="tool.name" class="icon-btn" type="button" :aria-label="tool.name" :title="tool.name"
      :disabled="disabled" @mousedown.prevent @click="apply(tool)"><component :is="tool.icon" :size="17" aria-hidden="true" /></button>
  </div>
</template>

<style scoped>
.journal-toolbar { display:flex; gap:4px; padding-block-end:4px; border-block-end:1px solid var(--line); }
.journal-toolbar .icon-btn { min-height:40px; width:42px; }
</style>
