<script setup>
import {computed,nextTick,onMounted,onBeforeUnmount,ref,watch} from 'vue'
import {useCategoryStore} from '../../stores/useCategoryStore.js'
import {categoryKey,categoryPinLimit,appendCategoryPin} from '../../lib/categories.js'
const props=defineProps({module:String,modelValue:String,cloud:Boolean})
const emit=defineEmits(['pick','close','notice'])
const catalog=useCategoryStore()
const dialog=ref(),input=ref(),manage=ref(false),mode=ref(''),term=ref(''),error=ref(''),highlight=ref(''),renameId=ref(''),deleting=ref(null),busy=ref(false)
const rows=computed(()=>catalog.list(props.module)), pinned=computed(()=>catalog.visible(props.module))
const groups=computed(()=>[pinned.value,rows.value.filter(r=>!pinned.value.some(p=>p.id===r.id))])
let cycle=0,timer,held,start,dragged,lastDrag=0
watch(term,()=>{cycle=0;error.value=''})
onMounted(()=>dialog.value.showModal())
onBeforeUnmount(()=>{dialog.value?.close();clearTimeout(timer);clearTimeout(held)})
async function edit(action,row){
  renameId.value=row?.id||'';mode.value=action;term.value=row?.name||'';error.value=''
  await nextTick();input.value?.focus()
}
function pick(row){emit('pick',row.id===props.modelValue?null:row.id);emit('close')}
async function submit(){
  const query=categoryKey(term.value);if(!query||busy.value)return
  busy.value=true
  try{
    if(mode.value==='rename'){await catalog.rename(props.module,renameId.value,term.value);await edit('');return}
    if(mode.value!=='new'){
      const candidates=rows.value.filter(r=>r.name_key.includes(query)).sort((a,b)=>Number(b.name_key.startsWith(query))-Number(a.name_key.startsWith(query))||a.sort-b.sort)
      if(candidates.length){
        const id=candidates[cycle++%candidates.length].id
        highlight.value=id
        Array.from(dialog.value.querySelectorAll('[data-cat]')).find(el=>el.dataset.cat===id)?.scrollIntoView({block:'nearest'})
        clearTimeout(timer);timer=setTimeout(()=>highlight.value='',1200);return
      }
      error.value=props.cloud?'没有匹配的分类':'没有匹配，可点新建';return
    }
    if(props.cloud)return
    const result=await catalog.create(props.module,term.value)
    if(result.duplicate)emit('notice','已有这个分类')
    emit('pick',result.row.id);emit('close')
  }catch(e){error.value=e.message}finally{busy.value=false}
}
function setPin(row,pin){
  const ids=pinned.value.map(p=>p.id)
  if(pin && ids.length>=categoryPinLimit)return
  catalog.setVisible(props.module,pin?appendCategoryPin(ids,row.id):ids.filter(id=>id!==row.id))
}
async function move(source,target){
  if(!source||source===target)return
  const ids=rows.value.map(r=>r.id).filter(id=>id!==source)
  ids.splice(Math.max(0,ids.indexOf(target)),0,source)
  try{
    await catalog.reorder(props.module,ids)
  }catch(e){error.value=e.message}
}
async function confirmRemoval(row) {
  deleting.value=row
  await nextTick()
  dialog.value?.querySelector('.cat-confirm')?.scrollIntoView({block:'nearest'})
}
function pointerDown(e,row){
  if(!manage.value)return
  start={x:e.clientX,y:e.clientY,row}
  clearTimeout(held);held=setTimeout(()=>{dragged=row},350)
}
function pointerUp(e){
  clearTimeout(held)
  const el=document.elementFromPoint(e.clientX,e.clientY)
  if(dragged){
    lastDrag=Date.now()
    if(props.cloud && el?.closest('[data-group]')) setPin(dragged,el.closest('[data-group]').dataset.group==='0')
    else if(el?.closest('[data-cat]'))void move(dragged.id,el.closest('[data-cat]').dataset.cat)
  }else if(start&&!props.cloud&&e.clientX<start.x-40)void confirmRemoval(start.row)
  start=null;dragged=null
}
async function remove(){
  if(props.cloud||!deleting.value||busy.value)return
  busy.value=true
  try{const row=deleting.value;await catalog.remove(props.module,row);if(row.id===props.modelValue)emit('pick',null);deleting.value=null}
  catch(e){error.value=e.message}finally{busy.value=false}
}
</script>
<template>
  <dialog ref="dialog" class="cat-sheet" :class="{cloud}" :aria-label="cloud?'筛选分类':'选择分类'"
    @cancel.prevent="emit('close')" @click.self="emit('close')" @close="emit('close')">
    <div class="cat-inner" @pointerup="pointerUp" @pointercancel="clearTimeout(held);dragged=null;start=null">
      <span class="cat-handle" aria-hidden="true"></span>
      <header>
        <h2>{{ cloud?'筛选分类':'选择分类' }}</h2>
        <button class="text-button" type="button" @click="manage=!manage;edit('');deleting=null">{{ manage?'完成':'管理' }}</button>
      </header>
      <div class="cat-scroll">
        <template v-if="cloud">
          <section v-for="(group,i) in groups" v-show="group.length || manage" :key="i" class="cat-group" :data-group="i"
            @dragover.prevent @drop.prevent="dragged&&setPin(dragged,i===0);dragged=null">
            <h3>{{ i?'其他分类':'常显分类' }}<small v-if="manage&&!i"> · {{ pinned.length }}/{{ categoryPinLimit }}</small></h3>
            <div class="cat-cloud">
              <button v-for="row in group" :key="row.id" :data-cat="row.id" class="cloud-choice" type="button"
                :class="{hit:highlight===row.id,managed:manage}" :aria-pressed="manage?i===0:row.id===modelValue"
                :aria-label="manage?(i?'设为常显 ':'取消常显 ')+row.name:row.name" :disabled="manage && i===1 && pinned.length>=categoryPinLimit" :draggable="manage && (!i || pinned.length<categoryPinLimit)"
                @dragstart="dragged=row" @pointerdown="pointerDown($event,row)"
                @click="Date.now()-lastDrag>450&&(manage?setPin(row,Boolean(i)):pick(row))">{{ row.name }}</button>
            </div>
          </section>
        </template>
        <div v-else v-for="(row,i) in rows" :key="row.id" :data-cat="row.id" class="cat-line"
          :class="{hit:highlight===row.id,selected:modelValue===row.id}" @pointerdown="pointerDown($event,row)"
          @dragover.prevent @drop.prevent="move(dragged?.id,row.id);dragged=null">
          <button type="button" class="cat-name" :aria-pressed="row.id===modelValue"
            @click="manage?edit('rename',row):pick(row)">{{ row.name }}</button>
          <template v-if="manage">
            <small v-if="row.is_system">系统</small>
            <button type="button" class="cat-delete" :aria-label="'删除'+row.name" @click="confirmRemoval(row)">删除</button>
            <button type="button" draggable="true" class="cat-grip" :aria-label="'移动'+row.name" @dragstart="dragged=row"
              @keydown.up.prevent="move(row.id,rows[Math.max(0,i-1)].id)" @keydown.down.prevent="i+1<rows.length&&move(rows[i+1].id,row.id)">≡</button>
          </template>
        </div>
        <div class="cat-tools">
          <div v-if="!cloud && deleting" class="cat-confirm">
            <p>删除「{{ deleting.name }}」？关联记录将保留。</p>
            <div><button class="btn btn-quiet" type="button" @click="deleting=null">取消</button>
              <button class="btn btn-danger" type="button" :disabled="busy" @click="remove">确认删除</button></div>
          </div>
          <template v-else-if="!cloud && !mode">
            <button class="btn btn-quiet" type="button" @click="edit('search')">搜索</button>
            <button class="btn btn-primary" type="button" @click="edit('new')">新建</button>
          </template>
          <div v-else class="cat-input">
            <input ref="input" :value="term" :aria-invalid="Boolean(error)"
              :placeholder="cloud?'搜索分类':mode==='search'?'定位分类':mode==='rename'?'分类名称':'新分类名称'"
              @input="term=mode==='new'||mode==='rename'?Array.from($event.target.value).slice(0,12).join(''):$event.target.value"
              @keydown.enter.prevent.stop="!$event.isComposing&&submit()" />
            <button class="text-button" type="button" @click="cloud?submit():edit('')">{{ cloud?'查找':'取消' }}</button>
          </div>
          <p v-if="error||catalog.error(module)" class="cat-error" role="alert">{{ error||catalog.error(module) }}</p>
        </div>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.cat-sheet { position:fixed; inset:auto 0 0; margin:0 auto; padding:0; border:1px solid var(--line);
  border-radius:20px 20px 0 0; background:var(--glass-solid); color:var(--text); width:min(100%,32rem); max-width:100vw; }
.cat-sheet::backdrop { background:#17102178; }
.cat-inner { display:flex; flex-direction:column; max-height:68vh; max-height:68dvh;
  padding-bottom:max(10px,env(safe-area-inset-bottom)); }
.cat-handle { width:36px; height:4px; flex:none; margin:8px auto 0; background:var(--line); border-radius:999px; }
.cat-inner header,.cat-input,.cat-line { display:flex; align-items:center; gap:8px; }
.cat-inner header { min-height:48px; justify-content:space-between; padding:0 16px; }
.cat-inner h2 { color:var(--heading); font-size:18px; font-weight:650; }
.cat-inner header button { min-height:44px; }
.cat-scroll { overflow:auto; overscroll-behavior:contain; padding:0 16px 12px; min-height:0; }
.cat-line { min-height:48px; padding-inline:12px; border-bottom:1px solid var(--line); font-size:15px; }
.cat-line.selected { border-radius:12px; border-bottom-color:transparent; background:var(--accent-soft); }
.cat-name { min-width:0; flex:1; text-align:start; min-height:48px; overflow-wrap:anywhere; }
.cat-grip,.cat-delete { min-height:40px; flex:none; }
.cat-grip { touch-action:none; min-width:28px; }
.cat-delete { color:var(--danger); }
.cat-line small { font-size:12px; color:var(--muted); }
.cat-group { padding:12px; margin:8px 0 12px; border:1px solid var(--line); border-radius:14px; }
.cat-group h3 { color:var(--muted); font-size:13px; font-weight:620; margin-bottom:8px; }
.cat-cloud { display:flex; flex-wrap:wrap; gap:8px; min-height:20px; }
.cloud-choice { max-width:100%; min-height:40px; padding:4px 14px; border:1px solid var(--line); border-radius:999px;
  background:var(--surface-alt); color:var(--text); font-size:15px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.cloud-choice[aria-pressed=true] { background:var(--accent-soft); color:var(--accent); border-color:var(--accent); }
.cloud-choice:disabled { opacity:.5; cursor:not-allowed; }
.cloud-choice.managed { touch-action:none; }
.cat-line.hit:not(.selected),.cat-cloud .hit { outline:2px solid var(--accent); outline-offset:-2px; }
.cat-tools { display:grid; gap:8px; margin-top:12px; }
.cat-tools>.btn { min-height:44px; border-radius:12px; }
.cat-confirm { display:grid; gap:8px; font-size:14px; }
.cat-confirm>div { display:flex; flex-wrap:wrap; gap:8px; justify-content:flex-end; }
.cat-confirm button { min-height:40px; }
.cat-input { min-height:44px; border:1px solid var(--line); padding:0 12px; border-radius:12px; }
.cat-input:has(input[aria-invalid=true]) { border-color:var(--danger); }
.cat-input input { min-width:0; flex:1; background:transparent; border:0; color:var(--text); font-size:16px; }
.cat-input button { flex:none; font-size:14px; min-height:40px; }
.cat-error { font-size:13px; color:var(--danger); }
</style>
