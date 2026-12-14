<script setup>
import FilterBar from '../components/records/FilterBar.vue'
import FilterEmpty from '../components/records/FilterEmpty.vue'
import {useFilterStore,filterRange} from '../stores/useFilterStore.js'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Plus, UsersRound } from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import PagedFeed from '../components/PagedFeed.vue'
import LoadState from '../components/LoadState.vue'
import SocialCard from '../components/records/SocialCard.vue'
import SocialEditor from '../components/records/SocialEditor.vue'
import ContactDirectory from '../components/records/ContactDirectory.vue'
import { localDate } from '../lib/dates.js'
import { startTaskClock } from '../lib/taskClock.js'
import { deleteSocialRecord, readSocialRecord, setSocialArchived, socialOverview, subscribeEntries } from '../repository/index.ts'
import '../components/records/recordTheme.css'

const selectionFilter=useFilterStore('social').state
const route = useRoute()
const router = useRouter()
const listRoute = { name:'social', params:{id:''} }
const id = computed(() => route.params.id || '')
const directory = computed(() => !id.value && route.query.tab === 'contacts')
const person=ref('')
const today=ref(localDate())
const filters=computed(()=>({...filterRange(selectionFilter,today.value),categoryId:selectionFilter.categoryId,archived:Boolean(selectionFilter.archived),person:person.value}))
const result = shallowRef(null)
const detail = shallowRef(null)
const loading = ref(true)
const error = ref('')
const message = ref('')
const mutationError = ref('')
const busy = ref(false)
const editing = ref(null)
const deleting = ref(null)
const deleteDialog = ref(null)
let queryVersion = 0
let unsubscribe
let stopClock

const loadNext = page => socialOverview({ ...filters.value, date:today.value, page })

async function refresh(background = false) {
  const version = ++queryVersion
  if (directory.value) return
  if (!background) {
    loading.value = true
    if (id.value) detail.value = null
  }
  error.value = ''
  try {
    if (id.value) {
      const row = await readSocialRecord(id.value)
      if (version === queryVersion) detail.value = row
    } else {
      const next=await loadNext(1)
      if(version===queryVersion){result.value=next
      }
    }
  } catch (cause) {
    if (version === queryVersion) error.value = cause.message || '情谊记录暂时无法加载。'
  } finally {
    if (version === queryVersion) loading.value = false
  }
}

onMounted(() => {
  stopClock = startTaskClock(() => { today.value = localDate() })
  watch([filters, id, directory], () => refresh(), { immediate:true })
  unsubscribe = subscribeEntries(() => { if (!busy.value) void refresh(true) })
})
onBeforeUnmount(() => { unsubscribe?.(); stopClock?.(); queryVersion++ })

function choosePerson(name) {
  person.value = name
  if (id.value) void router.replace(listRoute)
}

function openEditor(row = null) {
  editing.value = { row }
}

function saved(row) {
  editing.value = null
  message.value = row.photoCleanupPending ? '情谊记录已保存，照片清理待重试。' : '情谊记录已保存。'
  void refresh(true)
}

async function toggleArchive(row) {
  if (busy.value) return
  busy.value = true
  mutationError.value = ''
  message.value = ''
  try {
    await setSocialArchived(row.id, !row.is_archived, row.updated_at)
    message.value = row.is_archived ? '已取消归档。' : '情谊记录已归档。'
    await refresh(true)
  } catch (cause) { mutationError.value = cause.message }
  finally { busy.value = false }
}

function askDelete(row) {
  deleting.value = row
  mutationError.value = ''
  deleteDialog.value.showModal()
}

function cancelDelete() {
  if (busy.value) return
  deleteDialog.value.close()
  deleting.value = null
  mutationError.value = ''
}

async function confirmDelete() {
  if (!deleting.value || busy.value) return
  busy.value = true
  message.value = ''
  mutationError.value = ''
  try {
    const response = await deleteSocialRecord(deleting.value.id)
    deleteDialog.value.close()
    deleting.value = null
    if (id.value) await router.replace(listRoute)
    message.value = response?.photoCleanupPending ? '情谊记录已删除，照片清理待重试。' : '情谊记录已删除。'
    await refresh(true)
  } catch (cause) { mutationError.value = cause.message }
  finally { busy.value = false }
}
</script>

<template>
  <section class="compact-page record-theme record-theme-social" :class="{'compact-detail':id}">
    <PageHeader v-if="!id" compact title="人间留味" tag="情谊" :mark="UsersRound">
      <template v-if="!id && !directory" #actions>
        <button type="button" class="btn btn-primary" aria-label="添加情谊记录" @click="openEditor()"><Plus :size="15" aria-hidden="true" /> 添加</button>
      </template>
    </PageHeader>

    <nav v-if="!id" class="peek-switch" aria-label="人间留味视图">
      <RouterLink replace :to="listRoute" :aria-current="directory?undefined:'page'">记录</RouterLink>
      <RouterLink replace :to="{...listRoute, query:{tab:'contacts'}}" :aria-current="directory?'page':undefined">好友录</RouterLink>
    </nav>
    <ContactDirectory v-if="directory" />
    <template v-else>
      <template v-if="!id">
        <FilterBar module="social"/><button v-if="person" class="pill" type="button" @click="person=''">{{person}} ×</button>
      </template>

      <p v-if="!id && result && !loading && !error" class="muted text-sm tabular-nums" aria-label="记录统计">符合条件 {{ result.total }} 条</p>
      <p v-if="message" class="muted" role="status">{{ message }}</p>
      <p v-if="mutationError && !deleting" class="status-error" role="alert">{{ mutationError }}</p>
      <LoadState v-if="loading" state="loading" />
      <LoadState v-else-if="error" state="error" :message="error" @retry="refresh()" />
      <template v-else-if="id">
        <SocialCard v-if="detail" :record="detail" :busy="busy" detail @edit="openEditor" @archive="toggleArchive" @delete="askDelete" @person="choosePerson" />
        <LoadState v-else state="empty" message="找不到这条情谊记录。" />
      </template>
      <template v-else-if="result">
        
        <FilterEmpty v-if="!result.total" module="social" @clear="person=''"/>
        <PagedFeed v-else list-class="record-feed" row-class="record-feed-row" :first="result.rows" :total="result.total" :load-page="loadNext">
          <template #default="{ row }">
            <SocialCard v-memo="[row.id, row.updated_at, busy]" :record="row" :busy="busy"
              @view="router.push({name:'social',params:{id:row.id}})" @edit="openEditor" @archive="toggleArchive" @delete="askDelete" @person="choosePerson" />
          </template>
        </PagedFeed>
      </template>
    </template>
  </section>

  <dialog ref="deleteDialog" class="panel social-dialog" aria-labelledby="social-delete-title" @cancel.prevent="cancelDelete">
    <h2 id="social-delete-title" class="font-bold">将情谊记录移入回收站？</h2>
    <p>「{{ deleting?.title }}」将进入回收站，30 天内可恢复。到期后会清理关联图片。</p>
    <p v-if="mutationError" class="status-error" role="alert">{{ mutationError }}</p>
    <footer class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-quiet social-touch" :disabled="busy" autofocus @click="cancelDelete">取消</button>
      <button type="button" class="btn btn-danger social-touch" :disabled="busy" @click="confirmDelete">{{ busy ? '正在删除…' : '确认删除' }}</button>
    </footer>
  </dialog>
  <SocialEditor v-if="editing" :record="editing.row" @close="editing = null" @saved="saved" />
</template>

<style scoped>
.social-touch { min-width: 44px; min-height: 44px; overflow-wrap: anywhere; text-align: start; }
.social-dialog { color: var(--text); width: min(26rem, calc(100% - 1.5rem)); margin: auto; padding: .85rem; }
.social-dialog[open] { display: grid; gap: .65rem; }
.social-dialog::backdrop { background: rgb(25 20 33 / 52%); }
</style>
