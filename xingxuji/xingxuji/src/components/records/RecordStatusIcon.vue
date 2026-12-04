<script setup>
defineProps({ icon: { type: [Function,Object], required: true }, badge: [Function,Object] })
</script>

<template>
  <span class="record-status-icon" aria-hidden="true">
    <component :is="icon" :size="24" />
    <span v-if="badge" class="record-status-badge"><component :is="badge" :size="12" :stroke-width="2.5" /></span>
  </span>
</template>

<style scoped>
.record-status-icon { position: relative; width: 2.5rem; height: 2.25rem; display: grid; place-items: center; color: var(--record-icon-color); }
.record-status-badge { position: absolute; inset-inline-end: 0; inset-block-end: 0; display: grid; place-items: center;
  width: 1.05rem; height: 1.05rem; border-radius: .22rem; background: var(--surface); }
</style>
