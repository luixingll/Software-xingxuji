<script setup>
import { computed, onBeforeUnmount, ref, shallowReactive, watch } from 'vue'
import { PAGE_SIZE } from '../lib/paging.js'
import LoadState from './LoadState.vue'

const props = defineProps({
  first: { type: Array, default: () => [] },
  total: { type: Number, default: 0 },
  loadPage: { type: Function, required: true },
  resetKey: { type: [String, Number], default: '' },
  tag: { type: String, default: 'div' },
  rowTag: { type: String, default: 'div' },
  listClass: { type: String, default: '' },
  rowClass: { type: String, default: '' },
  estimate: { type: Number, default: 244 },
})
const pages = shallowReactive(new Map())
const heights = shallowReactive(new Map())
const failures = shallowReactive(new Map())
const requested = new Set()
const sentinel = ref()
const container = ref()
const scrollTop = ref(0)
const viewportHeight = ref(0)
const lastPage = ref(1)
const pending = ref(false)
const isVirtual = computed(() => props.total > 50)
const simple = computed(() => Array.from({ length: lastPage.value }, (_, index) => pages.get(index + 1) ?? []).flat())
const lastAvailable = computed(() => Math.max(1, Math.ceil(props.total / PAGE_SIZE)))
const measured = computed(() => {
  let delta = 0
  return [...heights.entries()].sort(([a],[b]) => a-b).map(([index,height]) => {
    delta += height - props.estimate
    return { index,delta }
  })
})
function offsetAt(index) {
  const sizes = measured.value
  let low = 0, high = sizes.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (sizes[mid].index < index) low = mid + 1
    else high = mid
  }
  return index * props.estimate + (sizes[low-1]?.delta ?? 0)
}
function indexAt(offset) {
  let low = 0, high = props.total
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (offsetAt(mid+1) <= offset) low = mid + 1
    else high = mid
  }
  return low
}
const start = computed(() => Math.max(0,indexAt(scrollTop.value) - 3))
const list = computed(() => {
  if (!isVirtual.value) return []
  const end = Math.min(props.total,indexAt(scrollTop.value + (viewportHeight.value || props.estimate * 3)) + 4)
  return Array.from({ length:Math.max(0,end-start.value) }, (_,i) => start.value+i)
})
const wrapperStyle = computed(() => ({ paddingTop:`${offsetAt(start.value)}px`,
  paddingBottom:`${offsetAt(props.total)-offsetAt((list.value.at(-1) ?? -1)+1)}px` }))
let generation = 0
let observer
let resize
let scrollFrame
const elements = new Map()
const pageOf = index => Math.floor(index / PAGE_SIZE) + 1
const rowAt = index => pages.get(pageOf(index))?.[index % PAGE_SIZE]

function observeRow(element, index) {
  const previous = elements.get(index)
  if (previous === element) return
  if (previous) resize?.unobserve(previous)
  if (!element) { elements.delete(index); return }
  if (!resize && typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver(entries => {
      for (const entry of entries) {
        const item = Number(entry.target.dataset.virtualIndex)
        if (elements.get(item) === entry.target) heights.set(item, Math.max(40,entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height))
      }
    })
  }
  elements.set(index, element)
  resize?.observe(element)
}

async function fetchPage(number) {
  if (number < 1 || number > lastAvailable.value || pages.has(number) || requested.has(number) || failures.has(number)) return
  const token = generation
  requested.add(number)
  pending.value = true
  try {
    const result = await props.loadPage(number)
    if (token !== generation) return
    pages.set(number, result.rows)
    if (!isVirtual.value && number === lastPage.value + 1) lastPage.value = number
    if (isVirtual.value && pages.size > 5) {
      const first = pageOf(list.value[0] ?? 0)
      const furthest = [...pages.keys()].sort((a,b) => Math.abs(b-first)-Math.abs(a-first)).at(0)
      pages.delete(furthest)
    }
  } catch (error) {
    if (token === generation) failures.set(number, error.message || '暂时无法读取，请重试。')
  } finally {
    if (token === generation) {
      requested.delete(number)
      pending.value = requested.size > 0
    }
  }
}

function updateScroll() {
  if (scrollFrame) return
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = undefined
    if (container.value) scrollTop.value = container.value.scrollTop
  })
}

function retry(number) { failures.delete(number); return fetchPage(number) }
function nextPage() { if (!pending.value) void fetchPage(lastPage.value + 1) }
watch([() => props.first, () => props.resetKey, isVirtual], ([rows]) => {
  generation++
  pages.clear()
  failures.clear()
  requested.clear()
  heights.clear()
  pages.set(1, rows)
  lastPage.value = 1
  pending.value = false
}, { immediate: true })
watch(container, (element, _, onCleanup) => {
  if (!element) return
  const measure = () => { viewportHeight.value = element.clientHeight; updateScroll() }
  measure()
  if (typeof ResizeObserver === 'undefined') return
  const sizeObserver = new ResizeObserver(measure)
  sizeObserver.observe(element)
  onCleanup(() => sizeObserver.disconnect())
}, { flush:'post' })
watch(() => props.resetKey, () => { if (container.value) container.value.scrollTop = scrollTop.value = 0 })
watch(list, visible => {
  if (!isVirtual.value) return
  for (const number of new Set(visible.map(pageOf))) void fetchPage(number)
}, { immediate:true,flush: 'post' })
watch(sentinel, element => {
  observer?.disconnect()
  if (!element || typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) nextPage()
  }, { rootMargin: '220px' })
  observer.observe(element)
}, { flush: 'post' })
onBeforeUnmount(() => {
  generation++
  if (scrollFrame) cancelAnimationFrame(scrollFrame)
  observer?.disconnect()
  resize?.disconnect()
  elements.clear()
  pages.clear()
})
</script>

<template>
  <div v-if="isVirtual" ref="container" class="virtual-feed"
    tabindex="0" aria-label="记录列表，可滚动查看更多" @scroll.passive="updateScroll">
    <component :is="tag" :style="wrapperStyle" class="virtual-feed-list">
      <component :is="rowTag" v-for="index in list" :key="index" :ref="node => observeRow(node,index)"
        :class="['virtual-feed-row',rowClass]" :data-virtual-index="index" :aria-posinset="index + 1" :aria-setsize="total">
        <slot v-if="rowAt(index)" :row="rowAt(index)" :index="index" />
        <LoadState v-else-if="failures.has(pageOf(index))" state="error" :message="failures.get(pageOf(index))" @retry="retry(pageOf(index))" />
        <div v-else class="virtual-feed-placeholder" :style="{ minHeight: estimate + 'px' }" role="status" aria-label="正在加载记录"></div>
      </component>
    </component>
  </div>
  <template v-else>
    <component :is="tag" :class="listClass">
      <component :is="rowTag" v-for="(row,index) in simple" :key="row.id ?? row.uuid ?? index" :class="rowClass">
        <slot :row="row" :index="index" />
      </component>
    </component>
    <div v-if="lastPage < lastAvailable" :key="lastPage" ref="sentinel" class="feed-more">
      <LoadState v-if="failures.has(lastPage+1)" state="error" :message="failures.get(lastPage+1)" @retry="retry(lastPage+1)" />
      <button v-else class="btn btn-quiet" type="button" :disabled="pending" @click="nextPage">
        {{ pending ? '正在加载…' : '加载更多' }}
      </button>
    </div>
  </template>
</template>

<style scoped>
.virtual-feed { height:min(68vh, 42rem); min-height:14rem; overflow:auto; overscroll-behavior-y:contain; }
.virtual-feed-list { list-style:none; margin:0; padding:0; }
.virtual-feed-row { min-width:0; padding-block-end:.55rem; display:flow-root; }
.virtual-feed-placeholder { background:var(--surface-alt); border-radius:.65rem; }
.feed-more { display:flex; justify-content:center; padding:.6rem 0; }
</style>
