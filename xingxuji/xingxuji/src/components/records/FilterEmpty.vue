<script setup>
import {useFilterStore} from '../../stores/useFilterStore.js'
const props=defineProps({module:String})
const emit=defineEmits(['clear'])
function clear(){const store=useFilterStore(props.module);store.clear();store.state.range='all';emit('clear')}
</script>
<template><p class="empty-state muted">当前筛选下没有记录 · <button type="button" class="text-button" @click="clear">清除筛选</button></p></template>
