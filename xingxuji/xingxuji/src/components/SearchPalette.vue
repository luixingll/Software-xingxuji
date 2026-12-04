<script setup>
import { X } from 'lucide-vue-next'
import { onMounted, ref } from 'vue'
import RecordSearch from './RecordSearch.vue'

const emit = defineEmits(['close'])
const dialog = ref(null), search = ref(null)
onMounted(()=>{ dialog.value.showModal(); search.value.focus() })
</script>

<template>
  <dialog ref="dialog" class="panel search-palette" aria-labelledby="palette-title"
    @cancel.prevent="emit('close')" @click.self="emit('close')">
    <div class="search-palette-body">
      <header><h2 id="palette-title">全局搜索</h2>
        <button type="button" class="icon-btn" aria-label="关闭搜索" @click="emit('close')"><X :size="19" /></button>
      </header>
      <RecordSearch ref="search" quick @navigate="emit('close')" />
      <small class="muted">↑ ↓ 选择 · Enter 打开 · Esc 关闭</small>
    </div>
  </dialog>
</template>

<style scoped>
.search-palette { margin:auto; padding:0; width:min(92vw,580px); max-height:82dvh; overflow:auto; color:var(--text); }
.search-palette::backdrop { background:#1b162975; }
.search-palette-body { padding:14px; display:grid; gap:12px; }
header { display:flex; align-items:center; justify-content:space-between; }
h2 { font-weight:700; }
</style>
