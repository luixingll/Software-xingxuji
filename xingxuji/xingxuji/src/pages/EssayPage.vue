<script setup>
import FilterBar from '../components/records/FilterBar.vue'
import FilterEmpty from '../components/records/FilterEmpty.vue'
import {useFilterStore,filterRange} from '../stores/useFilterStore.js'
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Feather } from 'lucide-vue-next'
import { activeArchiveId, subscribeEntries } from '../repository/index.ts'
import { listEssays, readEssay, changeEssay } from '../repository/essay.ts'
import EssayCard from '../components/records/EssayCard.vue'
import EssayEditor from '../components/records/EssayEditor.vue'
import { recordKinds } from '../components/records/recordKinds.js'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import PageHeader from '../components/PageHeader.vue'

const selectionFilter=useFilterStore('essay').state
const route=useRoute(),router=useRouter()
const id=computed(()=>route.params.id||'')
const trash=ref(false)
const view=computed(()=>trash.value?'trash':selectionFilter.archived?'archived':'active')
const rows=shallowRef([])
const total=ref(0)
const detail=ref(null)
const editing=ref(null)
const deleting=ref(null)
const confirmDialog=ref()
const error=ref('')
const loading=ref(true)
const busy=ref(false)
let serial=0
let unsubscribe
const loadNext=page=>listEssays({view:view.value,page,...(view.value==='trash'?{}:{...filterRange(selectionFilter),categoryId:selectionFilter.categoryId})})

async function refresh(background=false) {
  const request=++serial
  if(!background) { error.value=''; loading.value=true }
  try {
    if(id.value) {
      const row=await readEssay(id.value)
      if(request===serial) detail.value=row
    } else {
      const page=await loadNext(1)
      if(request===serial) { rows.value=page.rows; total.value=page.total }
    }
  } catch(cause) { if(request===serial) error.value=cause.message || '无法加载随笔。' }
  finally { if(request===serial) loading.value=false }
}
watch([id,view,()=>JSON.stringify(selectionFilter)],()=>refresh(),{immediate:true})
onMounted(()=>{unsubscribe=subscribeEntries(()=>refresh(true))})
onUnmounted(()=>{serial++; unsubscribe?.()})

function finish(row) {
  editing.value=null
  if(id.value) detail.value=row
  void refresh(true)
}

async function change(row,action) {
  if(busy.value) return
  busy.value=true
  error.value=''
  try {
    await changeEssay(row,action)
    if(action==='delete') {
      confirmDialog.value.close()
      deleting.value=null
      await router.replace({name:'essay',params:{id:''}})
    }
    await refresh(true)
  } catch(cause) { error.value=cause.message }
  finally { busy.value=false }
}
function ask(row) {
  deleting.value=row
  error.value=''
  confirmDialog.value.showModal()
}
</script>

<template>
  <section class="compact-page" :class="{'compact-detail':id}">
    <PageHeader v-if="!id" compact title="随笔" :mark="Feather">
      <template #actions><button class="btn btn-primary" aria-label="新增随笔" @click="editing={row:null}">+ 新增</button></template>
    </PageHeader>
    <template v-if="!id">
      <div class="flex flex-wrap items-end gap-2" aria-label="随笔筛选">
        <template v-if="view!=='trash'">
          <FilterBar module="essay"/>
        </template>
        <button v-if="!activeArchiveId" class="btn btn-quiet min-h-11" type="button"
          @click="trash=!trash">{{ view==='trash'?'返回随笔':'回收站' }}</button>
      </div>
    </template>

      <p v-if="!id && !trash && !loading && !error" class="muted text-sm tabular-nums" aria-label="记录统计">符合条件 {{ total }} 篇</p>
    <LoadState v-if="loading" state="loading" />
    <LoadState v-else-if="error&&!deleting" state="error" :message="error" @retry="refresh()" />
    <template v-else-if="id">
      <EssayCard v-if="detail" :row="detail" detail :busy="busy" @edit="editing={row:$event}" @archive="change($event,'archive')" @delete="ask" />
      <LoadState v-else state="empty" message="找不到这篇随笔。" />
    </template>
    <p v-else-if="!total&&trash">回收站没有随笔。</p><FilterEmpty v-else-if="!total" module="essay"/>
    <PagedFeed v-else tag="ol" row-tag="li" list-class="record-feed" row-class="record-feed-row"
      :first="rows" :total="total" :load-page="loadNext">
      <template #default="{row}">
        <EssayCard v-memo="[row.id, row.updated_at, view, busy]" :row="row" :trash="view==='trash'" :busy="busy"
          @edit="editing={row:$event}" @archive="change($event,'archive')" @delete="ask" @restore="change($event,'restore')" />
      </template>
    </PagedFeed>
    <EssayEditor v-if="editing" :row="editing.row" @saved="finish" @close="editing=null" />
    <dialog ref="confirmDialog" class="panel essay-delete" aria-labelledby="essay-delete-title"
      @cancel="busy&&$event.preventDefault()" @close="deleting=null">
      <h2 id="essay-delete-title" class="font-bold">移入回收站？</h2>
      <p>这篇随笔可在 30 天内恢复。到期后会清理关联图片。</p>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <footer class="flex gap-2 justify-end">
        <button type="button" class="btn btn-quiet min-h-11" :disabled="busy" @click="confirmDialog.close()">取消</button>
        <button type="button" class="btn btn-danger min-h-11" :disabled="busy" @click="change(deleting,'delete')">确认移入</button>
      </footer>
    </dialog>
  </section>
</template>

<style scoped>
.essay-delete { margin:auto; width:min(28rem,calc(100% - 1.5rem)); color:var(--text); padding:var(--record-card-padding); }
.essay-delete[open] { display:grid; gap:.75rem; }
.essay-delete::backdrop { background:rgb(25 20 33 / 52%); }
</style>
