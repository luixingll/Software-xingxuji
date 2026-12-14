<script setup>
import { computed } from 'vue'
import { Archive, ArchiveRestore, Check, Pencil, Plus, Trash2 } from 'lucide-vue-next'
import RecordActions from '../records/RecordActions.vue'

const props = defineProps({ wish: { type: Object, required: true }, busy: Boolean, detail:Boolean })
const emit = defineEmits(['action'])
const actions = computed(() => [
  ...(!props.detail ? [{ key:'edit', label:'编辑', icon:Pencil }] : []),
  { key:'progress', label:'记一笔', icon:Plus },
  ...(!props.wish.is_archived && props.wish.status === 'pending' ? [{ key:'fulfill', label:'实现', icon:Check }] : []),
  { key:'archive', label:props.wish.is_archived ? '取消归档' : '归档', icon:props.wish.is_archived ? ArchiveRestore : Archive },
  { key:'delete', label:'删除', icon:Trash2, danger:true },
])
</script>

<template>
  <RecordActions :detail="detail" :star-key="'wish:'+wish.id" :name="wish.title" :items="actions" :busy="busy" @select="emit('action',$event,wish)" />
</template>
