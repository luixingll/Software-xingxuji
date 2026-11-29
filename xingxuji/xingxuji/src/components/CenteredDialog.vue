<script setup>
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'

defineProps({
  title: { type: String, required: true },
  busy: Boolean,
})

const emit = defineEmits(['close'])
const dialog = ref(null)
const titleId = useId()
onMounted(() => dialog.value.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" class="centered-dialog panel" :aria-labelledby="titleId"
    @cancel.prevent="!busy && emit('close')">
    <h2 :id="titleId">{{ title }}</h2>
    <slot />
  </dialog>
</template>

<style>
.centered-dialog {
  position: fixed;
  inset: 0;
  width: min(calc(100% - 28px), 458px);
  height: fit-content;
  max-height: calc(100% - 28px);
  margin: auto;
  padding: clamp(15px, 4vw, 24px);
  color: var(--text);
  overflow: auto;
}
.centered-dialog:not([open]) { display: none; }
.centered-dialog[open] { display: grid; gap: 12px; }
.centered-dialog::backdrop { background: #1813228c; }
.centered-dialog > h2 { font: 700 21px/1.3 var(--serif); }
.centered-dialog > form { display: grid; gap: 12px; }
.centered-dialog .centered-dialog-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; margin-top: 4px; }
</style>
