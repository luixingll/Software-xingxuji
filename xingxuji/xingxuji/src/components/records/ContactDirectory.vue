<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LoadState from '../LoadState.vue'
import { contactPageSize, contactRelations, deleteContact, listContacts, readContact, saveContact } from '../../repository/contactDirectory.ts'
import { subscribeEntries } from '../../repository/index.ts'
import ContactEditor from './ContactEditor.vue'
import ContactSummary from './ContactSummary.vue'

const route=useRoute(), router=useRouter()
const search=ref(''), relation=ref(''), archived=ref(false), page=ref(1)
const rows=ref([]), total=ref(0), loading=ref(true), error=ref('')
const detail=ref(null), loadingDetail=ref(false), detailError=ref('')
const editing=ref(null), confirm=ref(), deleting=ref(null), busy=ref(false), message=ref('')
let request=0, detailRequest=0, debounce, unsubscribe
const pages=computed(()=>Math.max(1,Math.ceil(total.value/contactPageSize)))
const id=computed(()=>typeof route.query.contact==='string'?route.query.contact:'')
const select=contact=>router.push({name:'social',params:{id:''},query:{tab:'contacts',...(contact?{contact:contact.id}:{})}})

async function load(background=false) {
  const version=++request
  error.value=''
  if (!background) loading.value=true
  try {
    const result=await listContacts({search:search.value,relation:relation.value,archived:archived.value,page:page.value})
    if (version!==request) return
    total.value=result.total
    if (page.value>pages.value) { page.value=pages.value; return }
    rows.value=result.rows
  } catch (cause) { if (version===request) error.value=cause.message || '好友录暂时无法加载。' }
  finally { if (version===request) loading.value=false }
}
async function loadDetail(background=false) {
  const version=++detailRequest
  if (!id.value) { detail.value=null; return }
  if (!background) { detail.value=null; loadingDetail.value=true }
  detailError.value=''
  try {
    const row=await readContact(id.value)
    if (version===detailRequest) detail.value=row
  } catch (cause) { if (version===detailRequest) detailError.value=cause.message }
  finally { if (version===detailRequest) loadingDetail.value=false }
}
watch([search,relation,archived],()=>{
  clearTimeout(debounce)
  request++
  page.value=1
  loading.value=true
  debounce=setTimeout(()=>load(),180)
})
watch(page,()=>{ clearTimeout(debounce); void load() })
watch(id,()=>{ message.value=''; void loadDetail() },{immediate:true})
onMounted(()=>{
  void load()
  unsubscribe=subscribeEntries(()=>{ void load(true); if(!busy.value&&!editing.value) void loadDetail(true) })
})
onUnmounted(()=>{ request++;detailRequest++;clearTimeout(debounce);unsubscribe?.() })

async function changeArchive() {
  const row=detail.value
  busy.value=true
  detailError.value=''
  try {
    detail.value=await saveContact({...row,is_archived:!row.is_archived},row.updated_at)
    message.value=row.is_archived?'好友已取消归档。':'好友已归档。'
    void load(true)
  } catch(cause) { detailError.value=cause.message }
  finally { busy.value=false }
}
function askDelete() { deleting.value=detail.value; detailError.value=''; confirm.value.showModal() }
function closeConfirm() { if (!busy.value) { confirm.value.close(); deleting.value=null } }
async function remove() {
  if (!deleting.value||busy.value) return
  busy.value=true
  detailError.value=''
  try {
    await deleteContact(deleting.value.id)
    confirm.value.close()
    deleting.value=null
    await select(null)
    message.value='好友已删除，情谊记录与姓名快照已保留。'
    void load()
  } catch(cause) { detailError.value=cause.message }
  finally { busy.value=false }
}
async function saved(row) {
  editing.value=null
  if (id.value===row.id) detail.value=row
  else await select(row)
  message.value='好友已保存。'
  void load(true)
}
</script>

<template>
  <section class="grid gap-3 min-w-0">
    <template v-if="id">
      <button class="btn btn-quiet min-h-11 justify-self-start" @click="select(null)">← 好友录</button>
      <LoadState v-if="loadingDetail" state="loading" />
      <div v-else-if="detail" class="panel grid gap-4 p-4 overflow-hidden">
        <ContactSummary :contact="detail" detail />
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-quiet min-h-11" :disabled="busy" @click="editing={row:detail}">编辑</button>
          <button class="btn btn-quiet min-h-11" :disabled="busy" @click="changeArchive">{{ detail.is_archived?'取消归档':'归档' }}</button>
          <button class="btn btn-quiet min-h-11" :disabled="busy" @click="askDelete">删除</button>
        </div>
      </div>
      <p v-else-if="!detailError" class="panel p-4 muted">找不到这位好友。</p>
      <div v-if="detailError && !deleting" class="flex gap-2 items-center"><p role="alert" class="status-error">{{ detailError }}</p><button v-if="!detail" class="btn btn-quiet" @click="loadDetail()">重试</button></div>
    </template>
    <template v-else>
      <div class="panel p-3 grid gap-3">
        <div class="flex flex-wrap gap-2">
          <input v-model="search" class="field min-h-11 grow" type="search" aria-label="搜索好友" placeholder="搜索姓名、别名或标签" />
          <button class="btn btn-primary min-h-11" @click="editing={row:null}">+ 添加好友</button>
        </div>
        <div class="flex flex-wrap gap-2">
          <select v-model="relation" class="field min-h-11" aria-label="关系筛选">
            <option value="">全部关系</option><option v-for="(label,key) in contactRelations" :key="key" :value="key">{{ label }}</option>
          </select>
          <button class="btn btn-quiet min-h-11" :aria-pressed="archived" @click="archived=!archived">{{ archived?'已归档':'未归档' }}</button>
        </div>
      </div>
      <LoadState v-if="loading" state="loading" />
      <LoadState v-else-if="error" state="error" :message="error" @retry="load()" />
      <LoadState v-else-if="!rows.length" class="panel p-4" state="empty" :message="archived?'暂无符合条件的已归档好友。':'暂无符合条件的好友。'" />
      <ul v-else class="panel overflow-hidden divide-y list-none p-0">
        <li v-for="row in rows" :key="row.id">
          <button class="block w-full min-h-11 p-3 hover:bg-[var(--surface-alt)]" @click="select(row)"><ContactSummary :contact="row" /></button>
        </li>
      </ul>
      <nav v-if="pages>1" class="flex flex-wrap gap-2 items-center" aria-label="好友录分页">
        <button class="btn btn-quiet min-h-11" :disabled="page<=1" @click="page--">上一页</button>
        <span class="tabular-nums">{{ page }} / {{ pages }}</span>
        <button class="btn btn-quiet min-h-11" :disabled="page>=pages" @click="page++">下一页</button>
      </nav>
    </template>
    <p v-if="message" class="muted" role="status">{{ message }}</p>
    <ContactEditor v-if="editing" :contact="editing.row" @close="editing=null" @saved="saved" />
    <dialog ref="confirm" class="panel contact-confirm" @cancel.prevent="closeConfirm">
      <h2 class="font-bold">确认删除「{{ deleting?.name }}」？</h2>
      <p>情谊记录和姓名快照会保留。已同步的生日可在重要日中处理。</p>
      <p v-if="detailError" class="status-error" role="alert">{{ detailError }}</p>
      <div class="flex gap-2 justify-end">
        <button class="btn btn-quiet min-h-11" :disabled="busy" autofocus @click="closeConfirm">取消</button>
        <button class="btn btn-danger min-h-11" :disabled="busy" @click="remove">确认删除</button>
      </div>
    </dialog>
  </section>
</template>

<style scoped>
.contact-confirm { color:var(--text); width:min(26rem,calc(100% - 1.5rem)); margin:auto; padding:1rem; }
.contact-confirm[open] { display:grid; gap:.7rem; }
.contact-confirm::backdrop { background:rgb(25 20 33 / 52%); }
</style>
