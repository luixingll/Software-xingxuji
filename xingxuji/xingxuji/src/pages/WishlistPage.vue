<script setup>
import PagedFeed from '../components/PagedFeed.vue'
import { activeArchiveId } from '../repository/index.ts'
import { ChevronDown, ChevronLeft, ChevronRight, Plus, Sparkles, X } from 'lucide-vue-next'
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import WishActions from '../components/wishlist/WishActions.vue'
import WishCard from '../components/wishlist/WishCard.vue'
import WishEditor from '../components/wishlist/WishEditor.vue'
import WishPhotos from '../components/wishlist/WishPhotos.vue'
import WishRandom from '../components/wishlist/WishRandom.vue'
import WishTimeline from '../components/wishlist/WishTimeline.vue'
import { subscribeEntries } from '../repository/index.ts'
import { localDate } from '../lib/dates.js'
import { WISH_PAGE_SIZE, coverImages, wishCategories, wishGroup, wishGroups, wishPriorities, wishTime } from '../lib/wishlist.js'
import { deleteWish, deleteWishLog, fetchWish, fetchWishLogs, fetchWishlist, setWishArchived, wishlistStorageKey } from '../repository/index.ts'
import './wishlist.css'

const router = useRouter()
const route = useRoute()
const today = ref(localDate())
const category = ref('')
const opened = reactive({ upcoming: true, past: true, someday: false, fulfilled: false, archived: false })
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
const detailDialog = ref(null)
const detailLoading = ref(false)
const detailError = ref('')
const deleting = ref(null)
const deleteDialog = ref(null)
let listVersion = 0
let detailVersion = 0
let unsubscribe

const stats = computed(() => data.value?.stats)
const currentCount = computed(() => category.value ? stats.value?.categories[category.value] : stats.value?.total)
const completion = computed(() => stats.value?.total ? stats.value.fulfilled / stats.value.total * 100 : 0)
const groups = computed(() => Object.entries(wishGroups).map(([key, label]) => ({ key, label,
  ...data.value?.groups[key], total: data.value?.groups[key]?.total ?? 0, rows: data.value?.groups[key]?.rows ?? [],
})))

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
    detailDialog.value?.close()
    detail.value = null
    return
  }
  if (!background) detailLoading.value = true
  detailError.value = ''
  if (!detailDialog.value.open) detailDialog.value.showModal()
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
  for (const key of Object.keys(pages)) pages[key] = 1
  void refresh()
}

function toggleGroup(key) {
  opened[key] = !opened[key]
  if (opened[key]) void refresh(true)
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
    opened[key] = true
    pages[key] = 1
    notice.value = wish ? '愿望已更新。' : '新愿望已放入星愿罐。'
  } else if (mode === 'fulfill') {
    leaving.value = wish.id
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise(resolve => setTimeout(resolve, 170))
    opened.fulfilled = true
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
  <section class="wish-page" aria-labelledby="wishlist-heading">
    <PageHeader class="wish-page-header" :eyebrow-icon="Sparkles" eyebrow-text="愿望清单"
      title="星愿罐" title-id="wishlist-heading" subtitle="把想做的事，先放进罐子里，慢慢实现。">
      <template #actions>
        <button type="button" class="btn btn-primary wish-touch" @click="editor = { mode: 'wish' }">
          <Plus :size="18" aria-hidden="true" /> 新增愿望
        </button>
      </template>
    </PageHeader>

    <div class="panel wish-overview overflow-hidden">
      <div class="wish-progress">
        <div class="wish-progress-caption tabular-nums">
          <span class="wish-progress-total"><Sparkles :size="16" aria-hidden="true" /> 累计 {{ stats?.total ?? '—' }} 个</span>
          <span>已实现 {{ stats?.fulfilled ?? '—' }} 个</span>
        </div>
        <progress class="wish-progress-meter" aria-label="愿望实现进度" :value="completion" max="100"></progress>
      </div>
      <WishRandom :stats="stats" @changed="afterDraw" />
    </div>

    <div class="wish-category-tabs tabular-nums" aria-label="愿望分类">
      <button type="button" class="btn wish-touch" :class="!category ? 'btn-primary' : 'btn-quiet'"
        :aria-pressed="!category" @click="chooseCategory('')">全部 {{ stats?.total ?? 0 }}</button>
      <button v-for="name in wishCategories" :key="name" type="button" class="btn wish-touch"
        :class="category === name ? 'btn-primary' : 'btn-quiet'" :aria-pressed="category === name"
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
          <p v-if="!group.total" class="wish-empty muted">暂无愿望。</p>
          <PagedFeed v-else list-class="grid grid-cols-1 gap-3 md:grid-cols-2" :first="group.rows" :total="group.total" :load-page="number => loadWishPage(group.key,number)">
            <template #default="{ row: wish }">
              <WishCard :wish="wish" :today="today" :busy="busy || leaving === wish.id"
                :class="{ 'wish-leaving': leaving === wish.id }" @view="viewWish" @action="act" />
            </template>
          </PagedFeed>
        </div>
      </section>
    </template>
  </section>

  <dialog ref="detailDialog" class="panel wish-dialog wish-detail-dialog" aria-labelledby="wish-detail-heading" @cancel.prevent="closeDetail">
    <header class="wish-dialog-heading">
      <h2 id="wish-detail-heading">{{ detail?.title ?? '愿望详情' }}</h2>
      <button type="button" class="btn btn-quiet wish-touch" aria-label="关闭愿望详情" @click="closeDetail"><X :size="17" /></button>
    </header>
    <p v-if="detailLoading" class="muted" role="status">正在读取愿望详情…</p>
    <p v-else-if="detailError" class="status-error" role="alert">{{ detailError }}</p>
    <template v-else-if="detail">
      <div class="flex flex-wrap gap-2 items-center">
        <span class="wish-category">{{ detail.category }}</span>
        <span class="muted tabular-nums">{{ wishTime(detail, today) }}</span>
        <span class="muted">优先级 · {{ wishPriorities[detail.priority] }}</span>
      </div>
      <WishPhotos v-if="coverImages(detail).length" :photos="coverImages(detail)" cover />
      <p v-if="detail.description" class="wish-prose">{{ detail.description }}</p>
      <WishActions :wish="detail" :busy="busy" @action="act" />
      <WishTimeline :rows="journal.rows" :total="journal.total" :load-page="number => fetchWishLogs(detail.id, number)" :busy="busy"
        @edit="editor = { mode: 'edit', wish: detail, log: $event }" @remove="askDelete(detail, $event)" />
    </template>
    <p v-else class="muted">找不到这条愿望。</p>
    <p v-if="actionError && !deleting" class="status-error" role="alert">{{ actionError }}</p>
  </dialog>

  <dialog ref="deleteDialog" class="panel wish-dialog wish-small-dialog" aria-labelledby="wish-delete-heading" @cancel.prevent="cancelDelete">
    <h2 id="wish-delete-heading">{{ activeArchiveId ? '移入回收站？' : deleting?.log ? '永久删除这条记录？' : '永久删除这个愿望？' }}</h2>
    <p>{{ deleting?.log ? '本条感受与照片' : `「${deleting?.wish.title ?? ''}」及其感受与照片` }}{{ activeArchiveId ? '将移入回收站，保留 30 天。' : '将一并删除，无法恢复。' }}</p>
    <p v-if="actionError" class="status-error" role="alert">{{ actionError }}</p>
    <footer class="flex flex-wrap justify-end gap-2">
      <button type="button" class="btn btn-quiet wish-touch" :disabled="busy" autofocus @click="cancelDelete">取消</button>
      <button type="button" class="btn btn-quiet wish-touch" :disabled="busy" @click="confirmDelete">{{ busy ? '正在删除…' : '确认删除' }}</button>
    </footer>
  </dialog>
  <WishEditor v-if="editor" v-bind="editor" @close="editor = null" @saved="saved" />
</template>
