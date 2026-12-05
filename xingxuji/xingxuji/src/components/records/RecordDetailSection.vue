<script setup>
defineProps({ title:{ type:String, required:true }, count:Number })
</script>

<template>
  <section class="record-detail-section">
    <h3>{{ title }}<small v-if="count!=null">{{ count }} 张</small></h3>
    <slot />
  </section>
</template>

<style scoped>
.record-detail-section { display:grid; min-width:0; gap:10px; padding:14px 0 0; border-top:1px solid var(--line); }
.record-detail-section h3 { display:flex; align-items:center; gap:8px; min-width:0; margin:0;
  color:var(--record-icon-color,var(--accent)); font:650 15px/1.35 var(--sans); }
.record-detail-section h3 small { color:var(--muted); font:500 12px/1.3 var(--sans); white-space:nowrap; font-variant-numeric:tabular-nums; }
</style>
