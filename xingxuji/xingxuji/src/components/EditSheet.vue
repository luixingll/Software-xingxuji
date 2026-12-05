<script setup>
import { X } from 'lucide-vue-next'
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'

defineProps({
  title: { type:String, required:true },
  icon: [Object,Function],
  caption: String,
  locked: Boolean,
  formLabel: String,
})
const emit = defineEmits(['close','submit'])
const panel = ref(null)
const titleId = useId()
const close = () => panel.value?.close()
defineExpose({ close })
onMounted(() => panel.value.showModal())
onBeforeUnmount(close)
</script>

<template>
  <dialog ref="panel" class="edit-sheet" :aria-labelledby="titleId" @cancel.prevent="!locked && emit('close')">
    <form class="edit-sheet-frame" :aria-label="formLabel" @submit.prevent="emit('submit')">
      <header class="edit-sheet-header">
        <span class="edit-sheet-mark" v-if="icon"><component :is="icon" :size="21" :stroke-width="1.7" aria-hidden="true" /></span>
        <div class="edit-sheet-heading">
          <p v-if="caption">{{ caption }}</p>
          <h2 :id="titleId">{{ title }}</h2>
        </div>
        <button type="button" class="icon-btn edit-sheet-close" aria-label="关闭编辑窗口" :disabled="locked"
          autofocus @click="emit('close')"><X :size="20" aria-hidden="true" /></button>
      </header>
      <div class="edit-sheet-body"><div class="edit-sheet-fields"><slot /></div></div>
      <footer class="edit-sheet-footer"><slot name="actions" /></footer>
    </form>
  </dialog>
</template>

<style>
.edit-sheet {
  position:fixed;
  inset:0;
  margin:auto;
  width:min(640px, calc(100% - 32px));
  max-width:none;
  max-height:calc(100dvh - 32px);
  border:1px solid var(--line);
  border-radius:24px;
  background:var(--surface);
  color:var(--text);
  box-shadow:0 20px 80px #0e09184d;
  padding:0;
  overflow:hidden;
}
.edit-sheet::backdrop { background:#16111f8c; }
.edit-sheet-frame { display:grid; grid-template-rows:auto minmax(0,1fr) auto; height:min(76dvh,680px); }
.edit-sheet-header,.edit-sheet-footer { padding:12px 20px; display:flex; gap:12px; align-items:center; background:var(--surface); }
.edit-sheet-header { min-height:82px; border-bottom:1px solid var(--line);
  background:linear-gradient(125deg,var(--accent-soft),var(--surface) 64%); }
.edit-sheet-mark { display:grid; place-items:center; color:var(--accent); background:var(--surface);
  width:44px; height:44px; border:1px solid var(--line); border-radius:12px; flex:none; }
.edit-sheet-heading { min-width:0; flex:1; overflow-wrap:anywhere; }
.edit-sheet-heading h2 { color:var(--heading); font:650 clamp(18px,5.6vw,24px)/1.26 var(--serif); }
.edit-sheet-heading p { color:var(--muted); font-size:12px; margin-bottom:2px; }
.edit-sheet-close { width:44px; min-height:44px; border-radius:50%; margin-inline-start:auto; }
.edit-sheet-body { overflow:auto; overscroll-behavior:contain; scroll-padding:12px; background:var(--canvas); }
.edit-sheet-fields { display:grid; gap:12px; min-width:0; padding:16px 20px 24px; }
.edit-sheet-section { padding:14px; min-width:0; display:grid; gap:12px; border:1px solid var(--line);
  border-radius:16px; background:var(--surface); }
.edit-sheet-section legend { padding-inline:6px; font-size:13px; font-weight:650; color:var(--accent); }
.edit-sheet-fields > :is(label,fieldset,.date-calendar-field) { min-width:0; }
.edit-sheet-fields :is(label,legend) { color:var(--text); font-size:13px; font-weight:620; }
.edit-sheet-fields :is(input:not([type="checkbox"],[type="radio"],[type="file"],[type="range"]),select,textarea) {
  min-height:44px; min-width:0; max-width:100%; border-radius:10px;
}
.edit-sheet-fields :is(input,textarea) { scroll-margin-block:12px; }
.edit-sheet-fields textarea { line-height:1.7; }
.edit-sheet-fields .edit-sheet-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; min-width:0; }
.edit-sheet-fields .edit-sheet-grid > * { min-width:0; }
.edit-sheet-fields .edit-sheet-wide { grid-column:1/-1; }
.edit-sheet-footer { border-top:1px solid var(--line); justify-content:end; }
.edit-sheet-footer .btn { min-height:46px; }
.edit-sheet-footer .btn-primary { flex:1; max-width:300px; }
@media(max-width:699px) {
  .edit-sheet { inset:auto 0 0; width:100%; max-height:calc(100dvh - var(--sx-safe-top)); margin:0; border-radius:23px 23px 0 0; }
  .edit-sheet-frame { height:min(90dvh,calc(100dvh - var(--sx-safe-top))); }
  .edit-sheet-header { min-height:76px; padding:14px 16px 10px; }
  .edit-sheet-header::before { content:""; position:absolute; inset:5px 0 auto; margin-inline:auto; width:32px; height:3px;
    border-radius:20px; background:color-mix(in srgb,var(--muted) 40%,transparent); pointer-events:none; }
  .edit-sheet-fields { padding:16px max(12px,var(--sx-safe-right)) 20px max(12px,var(--sx-safe-left)); }
  .edit-sheet-footer { padding:8px max(16px,var(--sx-safe-right)) calc(8px + var(--sx-safe-bottom)) max(16px,var(--sx-safe-left)); }
  .edit-sheet-footer .btn-primary { max-width:none; }
}
@media(max-width:350px) {
  .edit-sheet-section { padding:11px; }
  .edit-sheet-fields .edit-sheet-grid { gap:8px; }
}
</style>
