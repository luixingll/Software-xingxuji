<script setup>
import { useVirtualList } from '@vueuse/core'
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
const lastPage = ref(1)
const pending = ref(false)
const isVirtual = computed(() => props.total > 200)
const indices = computed(() => isVirtual.value ? Array.from({ length: props.total }, (_, index) => index) : [])
const simple = computed(() => Array.from({ length: lastPage.value }, (_, index) => pages.get(index + 1) ?? []).flat())
const lastAvailable = computed(() => Math.max(1, Math.ceil(props.total / PAGE_SIZE)))
const { list, containerProps, wrapperProps } = useVirtualList(indices, {
  itemHeight: index => heights.get(index) ?? props.estimate,
  overscan: 4,
})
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
      const first = pageOf(list.value[0]?.index ?? 0)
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
    containerProps.onScroll()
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
watch(list, visible => {
  if (!isVirtual.value) return
  for (const number of new Set(visible.map(row => pageOf(row.index)))) void fetchPage(number)
}, { flush: 'post' })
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
  <div v-if="isVirtual" :ref="containerProps.ref" :style="containerProps.style" class="virtual-feed"
    tabindex="0" aria-label="记录列表，可滚动查看更多" @scroll.passive="updateScroll">
    <component :is="tag" v-bind="wrapperProps" class="virtual-feed-list">
      <component :is="rowTag" v-for="{ index } in list" :key="index" :ref="node => observeRow(node,index)"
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
.virtual-feed { height:min(68vh, 42rem); min-height:14rem; overscroll-behavior-y:contain; }
.virtual-feed-list { list-style:none; padding:0; }
.virtual-feed-row { min-width:0; padding-block-end:.55rem; display:flow-root; }
.virtual-feed-placeholder { background:var(--surface-alt); border-radius:.65rem; }
.feed-more { display:flex; justify-content:center; padding:.6rem 0; }
</style>
