<script setup>
import {computed} from 'vue'
import {filterStatuses,useFilterStore} from '../../stores/useFilterStore.js'
import CategoryRow from './CategoryRow.vue'
import YearMonthPicker from './YearMonthPicker.vue'
const props=defineProps({module:String})
const state=computed(()=>useFilterStore(props.module).state)
const month=computed({get:()=>state.value.yearMonth||'',set:v=>state.value.yearMonth=v||null})
const options=computed(()=>filterStatuses(props.module))
</script>
<template><div class="filter34" :class="{'filter-no-date':module==='contact'}" aria-label="记录筛选">
<div v-if="module!=='contact'" class="filter34-line"><button v-for="(label,key) in {month:'近一月',year:'近一年',all:'全部记录'}" :key="key" class="pill" type="button" :aria-pressed="state.range===key&&!month" @click="state.range=key;month=''">{{label}}</button><YearMonthPicker v-model="month"/></div>
<div class="filter34-line"><span>归档</span><button v-for="(label,i) in ['未归档','已归档']" :key="label" type="button" class="pill" :aria-pressed="state.archived===i" @click="state.archived=i">{{label}}</button>
<template v-if="options"><i></i><span>状态</span><button v-for="(label,key) in {'':'全部',...options}" :key="key" type="button" class="pill" :aria-pressed="(state.status||'')===key" @click="state.status=key||null">{{label}}</button></template></div>
<CategoryRow :module="module" mode="filter" v-model="state.categoryId"/>
</div></template>
<style scoped>
.filter34{min-width:0;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:repeat(3,28px);gap:8px;padding:0 clamp(0px,1vw,16px)}.filter-no-date{grid-template-rows:repeat(2,28px)}.filter34-line{display:flex;align-items:center;gap:4px;overflow-x:auto;scrollbar-width:none;white-space:nowrap;color:var(--muted);font-size:12px}.filter34-line::-webkit-scrollbar{display:none}.filter34-line>*{flex:none}.filter34-line>i{height:16px;width:1px;background:var(--line);margin:0 8px}.filter34-line :deep(.pill){height:28px;min-height:28px;padding:0 10px;font-size:12px}.filter34-line :deep(.year-month-trigger){margin-inline-start:auto}
</style>
