<script setup>
import {computed,watch} from 'vue'
import {useCategoryStore} from '../../stores/useCategoryStore.js'
import {categoryFor} from '../../lib/categories.js'

const props=defineProps({module:String,record:Object})
const catalog=useCategoryStore()
const id=computed(()=>categoryFor(props.module,props.record))
const name=computed(()=>id.value && catalog.name(props.module,props.record))
watch(()=>[props.module,id.value,catalog.scope()],()=>{if(id.value)void catalog.load(props.module)},{immediate:true})
</script>

<template><span v-if="name">{{ name }}</span></template>
