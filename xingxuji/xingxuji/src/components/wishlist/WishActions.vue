<script setup>
import { computed, ref } from 'vue'
import { Ellipsis } from 'lucide-vue-next'

const props = defineProps({ wish: { type: Object, required: true }, busy: Boolean })
const emit = defineEmits(['action'])
const menu = ref(null)
const actions = computed(() => [
  { key: 'edit', label: '编辑' },
  { key: 'progress', label: '记一笔' },
  ...(!props.wish.is_archived && props.wish.status === 'pending' ? [{ key: 'fulfill', label: '实现' }] : []),
  { key: 'archive', label: props.wish.is_archived ? '取消归档' : '归档' },
  { key: 'delete', label: '删除' },
])

function act(key) {
  if (menu.value) menu.value.open = false
  emit('action', key, props.wish)
}
</script>

<template>
  <div class="wish-desktop-actions" aria-label="愿望操作">
    <button v-for="item in actions" :key="item.key" class="btn btn-quiet wish-touch" type="button"
      :disabled="busy" @click="act(item.key)">{{ item.label }}</button>
  </div>
  <details ref="menu" class="wish-mobile-actions" data-back-menu @keydown.esc.stop="menu.open = false">
    <summary class="btn btn-quiet wish-touch" :aria-label="`更多操作 · ${wish.title}`"><Ellipsis :size="20" /></summary>
    <div class="wish-action-list">
      <button v-for="item in actions" :key="item.key" class="btn btn-quiet wish-touch" type="button"
        :disabled="busy" @click="act(item.key)">{{ item.label }}</button>
    </div>
  </details>
</template>

<style scoped>
.wish-desktop-actions, .wish-action-list { display: flex; flex-wrap: wrap; gap: .35rem; }
.wish-mobile-actions { display: none; }
.wish-mobile-actions summary { display: inline-flex; list-style: none; margin-bottom: .2rem; }
.wish-mobile-actions summary::-webkit-details-marker { display: none; }
@media (max-width: 767px) {
  .wish-desktop-actions { display: none; }
  .wish-mobile-actions { display: block; }
  .wish-mobile-actions:not([open]) .wish-action-list { display: none; }
}
</style>
