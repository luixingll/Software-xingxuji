<script setup>
defineProps({
  state: { type: String, required: true },
  kind: { type: String, default: 'list' },
  message: { type: String, default: '' },
})
defineEmits(['retry'])
</script>

<template>
  <div v-if="state === 'loading'" class="loading-skeleton" :data-kind="kind" role="status" aria-label="正在加载">
    <span v-for="index in kind === 'chart' ? 1 : 3" :key="index" aria-hidden="true"></span>
  </div>
  <div v-else-if="state === 'error'" class="load-feedback" role="alert">
    <p class="status-error">{{ message || '暂时无法读取，请重试。' }}</p>
    <button type="button" class="btn btn-quiet" @click="$emit('retry')">重试</button>
  </div>
  <p v-else-if="state === 'empty'" class="muted">{{ message || '暂无记录。' }}</p>
</template>

<style scoped>
.loading-skeleton { display:grid; gap:.65rem; }
.loading-skeleton span { display:block; min-height:3rem; border-radius:.65rem; background:var(--surface-alt); }
.loading-skeleton[data-kind="cards"] { grid-template-columns:repeat(3,minmax(0,1fr)); }
.loading-skeleton[data-kind="cards"] span { min-height:5rem; }
.loading-skeleton[data-kind="chart"] span { min-height:12rem; }
.load-feedback { display:flex; gap:.65rem; align-items:center; flex-wrap:wrap; }
</style>
