<script setup>
import PagedFeed from '../components/PagedFeed.vue'
import { ChevronDown, Plus, Sparkles } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import WishActions from '../components/wishlist/WishActions.vue'
import WishCard from '../components/wishlist/WishCard.vue'
import WishEditor from '../components/wishlist/WishEditor.vue'
import WishPhotos from '../components/wishlist/WishPhotos.vue'
import WishRandom from '../components/wishlist/WishRandom.vue'
import WishTimeline from '../components/wishlist/WishTimeline.vue'
import RecordDetailSection from '../components/records/RecordDetailSection.vue'
import { recordTarget } from '../lib/recordSearch.js'
import { subscribeEntries } from '../repository/index.ts'
import { localDate } from '../lib/dates.js'
import { WISH_PAGE_SIZE, coverImages, wishCategories, wishGroup, wishGroups, wishPriorities, wishTime } from '../lib/wishlist.js'
import { deleteWish, deleteWishLog, fetchWish, fetchWishLogs, fetchWishlist, setWishArchived, wishlistStorageKey } from '../repository/index.ts'
import './wishlist.css'

const router = useRouter()
const route = useRoute()
const today = ref(localDate())
const category = ref('')
const opened = reactive({ upcoming:false, past:false, someday:false, fulfilled:false, archived:false })
let chooseFirst = true
const pages = reactive(Object.fromEntries(Object.keys(wishGroups).map(key => [key, 1])))
const data = ref(null)
const loading = ref(true)
const listError = ref('')
const notice = ref('')
const actionError = ref('')
const busy = ref(false)
const leaving = ref(null)
const editor = ref(null)
const selection = computed(() => typeof route.query.wish === 'string' ? route.query.wish : '')
const detail = ref(null)
const journal = ref({ rows: [], total: 0 })
const journalPage = ref(1)
const detailLoading = ref(false)
const detailError = ref('')
const deleting = ref(null)
const deleteDialog = ref(null)
let listVersion = 0
let detailVersion = 0
let unsubscribe

const stats = computed(() => data.value?.stats)
const currentCount = computed(() => category.value ? stats.value?.categories[category.value] : stats.value?.total)
const groups = computed(() => Object.entries(wishGroups).map(([key, label]) => ({ key, label,
  ...data.value?.groups[key], total: data.value?.groups[key]?.total ?? 0, rows: data.value?.groups[key]?.rows ?? [],
})).filter(group=>group.total))
const pendingCount = computed(()=>groups.value.filter(group=>['upcoming','past','someday'].includes(group.key)).reduce((sum,group)=>sum+group.total,0))
const wishDetails = computed(()=>detail.value?.local_details ?? {})

async function loadWishPage(group,number) {
  const next = await fetchWishlist({today:today.value,category:category.value,pages:{[group]:number}})
  return next.groups[group] ?? {rows:[]}
}

async function refresh(background = false) {
  const version = ++listVersion
  if (!background) loading.value = true
  listError.value = ''
  today.value = localDate()
  try {
    const activePages = Object.fromEntries(Object.entries(pages).filter(([key]) => opened[key]))
    const next = await fetchWishlist({ today: today.value, category: category.value, pages: activePages })
    if (version !== listVersion) return
    if (chooseFirst) {
      chooseFirst = false
      const first = Object.keys(wishGroups).find(key=>next.groups[key]?.total)
      if (first && !opened[first]) { openGroup(first); return refresh(background) }
    }
    const changedPage = Object.keys(activePages).filter(key =>
      pages[key] > Math.max(1, Math.ceil((next.groups[key]?.total ?? 0) / WISH_PAGE_SIZE)))
    if (changedPage.length) {
      for (const key of changedPage) pages[key] = Math.max(1, Math.ceil((next.groups[key]?.total ?? 0) / WISH_PAGE_SIZE))
      return refresh(background)
    }
    data.value = next
  } catch (cause) {
    if (version === listVersion) listError.value = cause.message || '暂时无法读取愿望。'
  } finally {
    if (version === listVersion) loading.value = false
  }
}

async function refreshDetail(background = false) {
  const id = selection.value
  const version = ++detailVersion
  if (!id) {
    detail.value = null
    return
  }
  if (!background) detailLoading.value = true
  detailError.value = ''
  try {
    const wish = await fetchWish(id)
    if (version !== detailVersion) return
    const next = wish ? await fetchWishLogs(id, journalPage.value) : { rows: [], total: 0 }
    if (version !== detailVersion) return
    const maxPage = Math.max(1, Math.ceil(next.total / WISH_PAGE_SIZE))
    if (journalPage.value > maxPage) {
      journalPage.value = maxPage
      return refreshDetail(background)
    }
    detail.value = wish
    journal.value = next
  } catch (cause) {
    if (version === detailVersion) detailError.value = cause.message || '暂时无法读取详情。'
  } finally {
    if (version === detailVersion) detailLoading.value = false
  }
}

function refreshVisible() {
  return Promise.all([refresh(true), selection.value ? refreshDetail(true) : null])
}

function refreshSharedStorage(event) {
  if (event.key === wishlistStorageKey || event.key === null) refreshVisible()
}

onMounted(() => {
  void refresh()
  watch(selection, () => {
    journalPage.value = 1
    actionError.value = ''
    void refreshDetail()
  }, { immediate: true })
  unsubscribe = subscribeEntries(refreshVisible)
  window.addEventListener('storage', refreshSharedStorage)
})
onBeforeUnmount(() => {
  unsubscribe?.()
  window.removeEventListener('storage', refreshSharedStorage)
  listVersion++
  detailVersion++
})

function chooseCategory(value) {
  if (value === category.value) return
  category.value = value
  openGroup(null)
  chooseFirst = true
  for (const key of Object.keys(pages)) pages[key] = 1
  void refresh()
}

function toggleGroup(key) {
  openGroup(opened[key] ? null : key)
  if (opened[key]) void refresh(true)
}
function openGroup(active) {
  for (const key of Object.keys(opened)) opened[key]=key===active
}

function changePage(key, page) {
  pages[key] = page
  void refresh(true)
}

function viewWish(wish) {
  return router.push({ query: { ...route.query, wish: wish.id } })
}

function closeDetail() {
  const { wish, ...query } = route.query
  return router.replace({ query })
}

function askDelete(wish, log = null) {
  actionError.value = ''
  deleting.value = { wish, log }
  deleteDialog.value.showModal()
}

function cancelDelete() {
  if (busy.value) return
  deleteDialog.value.close()
  deleting.value = null
  actionError.value = ''
}

async function confirmDelete() {
  if (busy.value || !deleting.value) return
  const { wish, log } = deleting.value
  busy.value = true
  actionError.value = ''
  try {
    if (log) await deleteWishLog(wish.id, log.id)
    else await deleteWish(wish.id)
    deleting.value = null
    deleteDialog.value.close()
    if (!log && selection.value === wish.id) await closeDetail()
    notice.value = log ? '已删除这条感受记录。' : '已删除愿望及其记录。'
    refreshVisible()
  } catch (cause) { actionError.value = cause.message || '暂时无法删除，请重试。' }
  finally { busy.value = false }
}

async function act(action, wish) {
  actionError.value = ''
  if (action === 'delete') return askDelete(wish)
  if (action !== 'archive') {
    editor.value = { mode: action === 'edit' ? 'wish' : action, wish }
    return
  }
  busy.value = true
  try {
    await setWishArchived(wish, !wish.is_archived)
    notice.value = wish.is_archived ? '已取消归档。' : '愿望已归档。'
    refreshVisible()
  } catch (cause) { actionError.value = cause.message || '暂时无法更新归档状态。' }
  finally { busy.value = false }
}

async function saved(row) {
  const { mode, wish } = editor.value
  editor.value = null
  if (mode === 'wish') {
    const key = wishGroup(row, today.value)
    if (category.value && category.value !== row.category) chooseCategory(row.category)
    openGroup(key)
    pages[key] = 1
    notice.value = wish ? '愿望已更新。' : '新愿望已放入星愿罐。'
  } else if (mode === 'fulfill') {
    leaving.value = wish.id
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise(resolve => setTimeout(resolve, 170))
    openGroup('fulfilled')
    pages.fulfilled = 1
    notice.value = '这条愿望已实现。'
  } else notice.value = mode === 'edit' ? '感受已更新。' : '已记下这份感受。'
  if (mode === 'progress' || mode === 'fulfill') journalPage.value = 1
  await refreshVisible()
  if (mode === 'fulfill') leaving.value = null
}

function afterDraw(message) {
  if (message) notice.value = message
  refreshVisible()
}
</script>

<template>
  <section v-if="!selection" class="wish-page compact-page" aria-labelledby="wishlist-heading">
    <PageHeader compact title="星愿罐" title-id="wishlist-heading" :mark="Sparkles">
      <template #actions>
        <button type="button" class="btn btn-primary wish-touch" @click="editor = { mode: 'wish' }">
          <Plus :size="18" aria-hidden="true" /> 新增愿望
        </button>
      </template>
    </PageHeader>

    <div class="wish-overview">
      <dl class="wish-summary-grid tabular-nums" aria-label="愿望统计">
        <div><dt>待实现</dt><dd>{{ data ? pendingCount : '—' }}</dd></div>
        <div><dt>已实现</dt><dd>{{ stats?.fulfilled ?? '—' }}</dd></div>
        <div><dt>累计</dt><dd>{{ stats?.total ?? '—' }}</dd></div>
      </dl>
      <WishRandom :stats="stats" @changed="afterDraw" />
    </div>

    <div class="pill-row tabular-nums" aria-label="愿望分类">
      <button type="button" class="pill"
        :aria-pressed="!category" @click="chooseCategory('')">全部 {{ stats?.total ?? 0 }}</button>
      <button v-for="name in wishCategories" :key="name" type="button" class="pill"
        :aria-pressed="category === name"
        @click="chooseCategory(name)">{{ name }} {{ stats?.categories[name] ?? 0 }}</button>
    </div>

    <p v-if="notice" class="muted" role="status">{{ notice }}</p>
    <p v-if="actionError && !selection && !deleting" class="status-error" role="alert">{{ actionError }}</p>
    <p v-if="loading" class="muted" role="status">正在读取愿望…</p>
    <div v-else-if="listError" class="flex gap-2 flex-wrap items-center">
      <p class="status-error" role="alert">{{ listError }}</p>
      <button type="button" class="btn btn-quiet wish-touch" @click="refresh()">重试</button>
    </div>
    <template v-else-if="data">
      <p v-if="!currentCount" class="muted">{{ category ? '这个分类还没有愿望。' : '星愿罐里还没有愿望。' }}</p>
      <section v-for="group in groups" :key="group.key" class="wish-group" :aria-labelledby="`wish-label-${group.key}`">
        <h2 :id="`wish-label-${group.key}`" class="panel wish-group-heading">
          <button type="button" class="wish-group-toggle wish-touch" :aria-expanded="opened[group.key]"
            :aria-controls="`wish-group-${group.key}`" @click="toggleGroup(group.key)">
            <span>{{ group.label }} <small class="muted tabular-nums">{{ group.total }}</small></span>
            <ChevronDown :size="18" :class="{ 'wish-chevron-open': opened[group.key] }" aria-hidden="true" />
          </button>
        </h2>
        <div v-if="opened[group.key]" :id="`wish-group-${group.key}`" class="grid gap-3">
          <PagedFeed list-class="grid grid-cols-1 gap-3 md:grid-cols-2" :first="group.rows" :total="group.total" :load-page="number => loadWishPage(group.key,number)">
            <template #default="{ row: wish }">
              <WishCard :wish="wish" :today="today" :busy="busy || leaving === wish.id"
                :class="{ 'wish-leaving': leaving === wish.id }" @view="viewWish" @action="act" />
            </template>
          </PagedFeed>
        </div>
      </section>
    </template>
  </section>

  <section v-else class="wish-page compact-page compact-detail" aria-labelledby="wish-detail-heading">
    <PageHeader compact :title="detail?.title ?? '愿望详情'" title-id="wish-detail-heading">
      <template v-if="detail" #actions><WishActions :wish="detail" :busy="busy" detail @action="act" /></template>
    </PageHeader>
    <p v-if="detailLoading" class="muted" role="status">正在读取愿望详情…</p>
    <p v-else-if="detailError" class="status-error" role="alert">{{ detailError }}</p>
    <template v-else-if="detail">
      <div class="panel wish-detail-overview">
        <WishPhotos :photos="coverImages(detail)" cover full class="[--record-artwork-width:72px]" />
        <div class="grid gap-2 justify-items-start">
          <span class="wish-category">{{ detail.category }}</span>
          <span class="muted tabular-nums">{{ wishTime(detail, today) }}</span>
          <span class="muted">优先级 · {{ wishPriorities[detail.priority] }}</span>
        </div>
      </div>
      <div class="panel wish-detail-notes" v-if="detail.description || wishDetails.steps?.length || wishDetails.related?.length || wishDetails.tags">
        <RecordDetailSection v-if="detail.description" title="为什么想"><p class="wish-prose">{{ detail.description }}</p></RecordDetailSection>
        <RecordDetailSection v-if="wishDetails.steps?.length" title="实现路径">
          <p class="muted tabular-nums">{{ wishDetails.steps.filter(step=>step.done).length }} / {{ wishDetails.steps.length }} 已完成</p>
          <ul class="grid gap-2">
            <li v-for="(step,index) in wishDetails.steps" :key="index"><span aria-hidden="true">{{ step.done?'✓':'○' }}</span> {{ step.name }}</li>
          </ul>
        </RecordDetailSection>
        <RecordDetailSection v-if="wishDetails.related?.length" title="为此留下的记录">
          <div class="pill-row"><RouterLink v-for="row in wishDetails.related" :key="row.id" class="pill" :to="recordTarget(row)">{{ row.title }}</RouterLink></div>
        </RecordDetailSection>
        <RecordDetailSection v-if="wishDetails.tags" title="标签">
          <div class="flex flex-wrap gap-2"><span v-for="tag in wishDetails.tags.split('、')" :key="tag" class="tag">{{ tag }}</span></div>
        </RecordDetailSection>
      </div>
      <footer class="detail-edit-bar">
        <div class="wish-detail-actions">
          <button class="btn" :class="detail.status==='pending'&&!detail.is_archived?'btn-quiet':'btn-primary'" type="button" :disabled="busy"
            @click="act('edit',detail)">编辑愿望</button>
          <button v-if="detail.status==='pending'&&!detail.is_archived" class="btn btn-primary" type="button" :disabled="busy" @click="act('fulfill',detail)">标记实现</button>
        </div>
      </footer>
      <WishTimeline :rows="journal.rows" :total="journal.total" :load-page="number => fetchWishLogs(detail.id, number)" :busy="busy"
        @edit="editor = { mode: 'edit', wish: detail, log: $event }" @remove="askDelete(detail, $event)" />
    </template>
    <p v-else class="muted">找不到这条愿望。</p>
    <p v-if="actionError && !deleting" class="status-error" role="alert">{{ actionError }}</p>
  </section>

  <dialog ref="deleteDialog" class="panel wish-dialog wish-small-dialog" aria-labelledby="wish-delete-heading" @cancel.prevent="cancelDelete">
    <h2 id="wish-delete-heading">移入回收站？</h2>
    <p>{{ deleting?.log ? '本条感受' : `「${deleting?.wish.title ?? ''}」及其感受` }}将进入回收站，30 天内可恢复。到期后会清理关联图片。</p>
    <p v-if="actionError" class="status-error" role="alert">{{ actionError }}</p>
    <footer class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-quiet wish-touch" :disabled="busy" autofocus @click="cancelDelete">取消</button>
      <button type="button" class="btn btn-quiet wish-touch" :disabled="busy" @click="confirmDelete">{{ busy ? '正在删除…' : '确认删除' }}</button>
    </footer>
  </dialog>
  <WishEditor v-if="editor" v-bind="editor" @close="editor = null" @saved="saved" />
</template>

<style scoped>
.wish-summary-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); border-block:1px solid var(--line); padding:10px 0; }
.wish-summary-grid div { display:flex; flex-direction:column-reverse; align-items:center; color:var(--muted); white-space:nowrap; }
.wish-summary-grid div+div { border-inline-start:1px solid var(--line); }
.wish-summary-grid dd { font-size:20px; font-weight:650; color:var(--heading); }
.wish-summary-grid dt { font-size:12px; }
.wish-detail-overview { display:flex; align-items:center; gap:14px; padding:16px; }
.wish-detail-notes { display:grid; gap:14px; padding:16px; }
.wish-detail-notes :deep(section:first-child) { border-top:0; padding-top:0; }
.wish-detail-actions { display:flex; gap:10px; width:min(100%,46rem); margin-inline:auto; }
.wish-detail-actions .btn { flex:1; min-width:0; }
</style>
