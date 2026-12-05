<script setup>
defineProps({ items:Array, variant:{type:String,default:'rows'}, active:String, interactive:Boolean })
defineEmits(['select'])
</script>

<template>
  <section class="panel record-stat-card" :class="'stat-'+variant" aria-label="记录统计">
    <component :is="interactive?'button':'div'" v-for="item in items" :key="item.key || item.label"
      :type="interactive?'button':undefined" :aria-pressed="interactive?active===item.key:undefined"
      class="stat-cell" @click="interactive && $emit('select',item.key)">
      <span class="stat-label"><component :is="item.icon" v-if="item.icon" :size="16" aria-hidden="true" />{{ item.label }}</span>
      <strong class="tabular-nums">{{ item.value }}<small v-if="item.unit">{{ item.unit }}</small></strong>
    </component>
  </section>
</template>

<style scoped>
.record-stat-card { display:grid; overflow:hidden; border-radius:12px; }
.stat-cell { min-width:0; min-height:42px; display:flex; align-items:center; justify-content:space-between; gap:5px 8px; padding:7px 12px; text-align:start; }
.stat-rows .stat-cell+.stat-cell { border-top:1px solid var(--line); }
.stat-two,.stat-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }
.stat-two .stat-cell:nth-child(even),.stat-grid .stat-cell:nth-child(even) { border-inline-start:1px solid var(--line); }
.stat-grid .stat-cell:nth-child(n+3) { border-top:1px solid var(--line); }
.stat-grid .stat-cell { flex-wrap:wrap; }
.stat-label { display:flex; align-items:center; gap:6px; color:var(--muted); font-size:12px; }
.stat-label svg { color:var(--record-icon-color,var(--accent)); flex:none; }
.stat-cell strong { font-size:17px; line-height:1.25; color:var(--heading); overflow-wrap:anywhere; }
.stat-cell small { margin-inline-start:4px; font-size:.72em; font-weight:550; color:var(--muted); }
.stat-cell[aria-pressed="true"] { background:var(--accent-soft); }
</style>
