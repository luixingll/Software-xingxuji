<script setup>
import {computed,ref,watch,nextTick} from 'vue'
import CategoryListSheet from './CategoryListSheet.vue'
import CategoryCloudSheet from './CategoryCloudSheet.vue'
import {useCategoryStore} from '../../stores/useCategoryStore.js'
const props=defineProps({module:String,mode:{type:String,default:'edit'}})
const model=defineModel({default:null})
const catalog=useCategoryStore(),open=ref(false),notice=ref(''),trigger=ref()
watch(()=>[props.module,catalog.scope()],()=>{open.value=false;notice.value='';void catalog.load(props.module)},{immediate:true})
const rows=computed(()=>catalog.list(props.module)),pins=computed(()=>catalog.visible(props.module))
const extra=computed(()=>!pins.value.some(row=>row.id===model.value)&&rows.value.find(row=>row.id===model.value))
const editorRows=computed(()=>extra.value?[...pins.value,extra.value]:pins.value)
async function close(){open.value=false;await nextTick();trigger.value?.focus()}
function choose(row){model.value=model.value===row.id?null:row.id;notice.value=''}
</script>
<template>
<div class="cat-block">
  <fieldset v-if="mode==='edit'" class="editor-category">
    <legend>分类</legend>
    <div class="edit-choice-row">
      <button v-for="row in editorRows" :key="row.id" type="button" class="edit-choice"
        :title="row.name" :aria-pressed="model===row.id" @click="choose(row)">{{ row.name }}</button>
      <button ref="trigger" type="button" class="edit-choice" :aria-label="rows.length?'更多分类':'添加分类'"
        aria-haspopup="dialog" @click="open=true">{{ rows.length?'…':'＋ 添加分类' }}</button>
    </div>
  </fieldset>
  <div v-else class="cat-row" aria-label="分类">
    <span>分类</span>
    <template v-if="rows.length">
      <button v-for="row in editorRows" :key="row.id" type="button" class="cat-chip" :title="row.name"
        :aria-pressed="model===row.id" @click="choose(row)">{{ row.name }}</button>
      <button ref="trigger" type="button" class="cat-chip cat-more" aria-label="更多分类" aria-haspopup="dialog" @click="open=true">…</button>
    </template>
    <button v-else ref="trigger" type="button" class="cat-chip cat-add" @click="open=true">＋ 添加分类</button>
  </div>
<component v-if="open" :is="mode==='edit'?CategoryListSheet:CategoryCloudSheet" :module="module" :model-value="model" @pick="model=$event" @notice="notice=$event" @close="close"/>
<span v-if="notice" role="status" class="cat-toast">{{notice}}</span></div>
</template>
<style>
.cat-block { min-width:0; grid-column:1/-1; position:relative; }
.editor-category { min-width:0; }
.editor-category .edit-choice { max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.cat-row { display:flex; align-items:center; gap:4px; height:28px; font-size:12px; color:var(--muted); }
.cat-row > span { flex:none; }
.cat-chip { min-width:0; height:28px; border:1px solid var(--line); border-radius:999px; padding:0 8px;
  background:var(--surface-alt); color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-size:12px; }
.cat-row .cat-chip:not(.cat-more,.cat-add) { max-width:96px; }
.cat-chip[aria-pressed=true],.filter34 .pill[aria-pressed=true] { background:var(--accent-soft); color:var(--accent);
  border-color:color-mix(in srgb,var(--accent) 44%,var(--line)); }
.cat-more { flex:0 0 40px; margin-inline-start:auto; }
.cat-add { border-style:dashed; }
.cat-toast { position:absolute; z-index:2; top:100%; padding:4px 12px; color:var(--text);
  background:var(--surface); border:1px solid var(--line); border-radius:12px; }
</style>
