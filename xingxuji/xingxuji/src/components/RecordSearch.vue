<script setup>
import JournalPreview from './diary/JournalPreview.vue'
import PrivacyGate from './settings/PrivacyGate.vue'
import { lockMask, lockedNames, isLocked } from '../lib/privacy.js'
import { Search } from 'lucide-vue-next'
import { computed, nextTick, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { localDate } from '../lib/dates.js'
import { recordTarget, searchKinds, searchRecords, searchSize } from '../lib/recordSearch.js'

const props = defineProps({ quick:Boolean })
const emit = defineEmits(['navigate'])
const router = useRouter()
const input = ref(null)
const ident = useId()
const term = ref(''), kind = ref(''), year = ref(''), page = ref(1)
const rows = shallowRef([])
const loading = ref(false), error = ref(''), more = ref(false), retry = ref(0), highlighted = ref(0)
const showGate = ref(false)
const visible = computed(()=>props.quick ? rows.value.slice(0,8) : rows.value)
const currentYear = Number(localDate().slice(0,4))
const years = Array.from({length:currentYear-1899},(_,index)=>currentYear-index)

function focus() { input.value?.focus() }
defineExpose({ focus })
onMounted(focus)

watch(lockMask, (mask, previous) => {
  if (mask & ~previous) term.value = ''
}, { flush:'sync' })
watch([term,kind,year,retry,lockMask], () => {
  if (!lockMask.value) showGate.value = false
  page.value = 1
  rows.value = []
  more.value = false
  highlighted.value = 0
}, { flush:'sync' })

watch([term,kind,year,page,retry,lockMask], ([query,module,yr,number], _, onCleanup) => {
  error.value = ''
  loading.value = Boolean(query.trim()) && !isLocked(module)
  if (!loading.value) return
  const controller = new AbortController()
  const timer = setTimeout(async () => {
    try {
      const data = await searchRecords({term:query,kind:module,year:yr,page:number,signal:controller.signal})
      if (controller.signal.aborted) return
      more.value = data.length > searchSize
      rows.value = [...(number === 1 ? [] : rows.value),...data.slice(0,searchSize)]
    } catch {
      if (!controller.signal.aborted) error.value = '暂时无法搜索，请重试。'
    } finally {
      if (!controller.signal.aborted) loading.value = false
    }
  },number === 1 ? 160 : 0)
  onCleanup(()=>{ clearTimeout(timer); controller.abort() })
}, { flush:'sync' })

function open(row) {
  emit('navigate')
  void router.push(recordTarget(row))
}
function arrows(event) {
  if (event.isComposing || !visible.value.length) return
  if (event.key === 'Enter') {
    event.preventDefault()
    open(visible.value[highlighted.value])
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const size = visible.value.length
  highlighted.value = (highlighted.value + (event.key === 'ArrowDown' ? 1 : size-1)) % size
  nextTick(()=>document.getElementById(ident+'-'+highlighted.value)?.scrollIntoView({block:'nearest'}))
}
</script>

<template>
  <section class="record-search" role="search" aria-label="全局搜索">
    <label class="record-search-input">
      <Search :size="20" aria-hidden="true" />
      <input :id="quick ? ident : 'record-search-input'" ref="input" v-model="term" type="search"
        maxlength="100" aria-label="搜索记录" placeholder="搜索标题、标签或正文" autocomplete="off" @keydown="arrows"
        :aria-activedescendant="quick && visible.length ? ident+'-'+highlighted : undefined"
        :role="quick ? 'combobox' : undefined" :aria-controls="quick ? ident+'-results' : undefined"
        :aria-expanded="quick ? Boolean(visible.length) : undefined" />
    </label>
    <div v-if="!quick" class="record-search-filters">
      <label class="field">模块<select v-model="kind"><option value="">全部模块</option>
        <option v-for="(label,key) in searchKinds" :key="key" :value="key">{{ label }}</option>
      </select></label>
      <label class="field">年份<select v-model="year"><option value="">全部年份</option>
        <option v-for="value in years" :key="value" :value="String(value)">{{ value }} 年</option>
      </select></label>
    </div>
    <template v-if="lockMask && (!kind || isLocked(kind))">
      <button class="text-button justify-self-start" type="button" @click="showGate=!showGate">{{ showGate ? '收起验证' : lockedNames + '已锁定，解锁后搜索' }}</button>
      <PrivacyGate v-if="showGate" />
    </template>
    <p v-if="error" class="status-error" role="alert">{{ error }} <button class="btn btn-quiet" @click="retry++">重试</button></p>
    <p v-else-if="loading && !rows.length" class="muted" role="status">正在搜索…</p>
    <p v-else-if="term.trim() && !rows.length && !isLocked(kind)" class="muted" role="status">没有找到匹配的记录。</p>
    <ul v-if="visible.length" :id="ident+'-results'" class="record-search-results" :role="quick ? 'listbox' : undefined">
      <li v-for="(row,index) in visible" :key="row.kind+row.id" :role="quick ? 'presentation' : undefined">
        <button v-if="quick" :id="ident+'-'+index" class="record-search-result" type="button" tabindex="-1" role="option"
          :aria-selected="index===highlighted" @mousemove="highlighted=index" @click="open(row)">
          <strong>{{ row.title }}</strong><small class="muted">{{ searchKinds[row.kind] }} · {{ row.day }}</small>
          <JournalPreview v-if="row.kind==='diary' && row.snippet" :text="row.snippet" :term="term" />
        </button>
        <RouterLink v-else :id="ident+'-'+index" class="record-search-result" :to="recordTarget(row)">
          <strong>{{ row.title }}</strong>
          <small class="muted">{{ searchKinds[row.kind] }} · {{ row.day }}<template v-if="row.is_archived"> · 已归档</template></small>
          <JournalPreview v-if="row.kind==='diary' && row.snippet" :text="row.snippet" :term="term" />
          <p v-else-if="row.snippet">{{ row.snippet }}</p>
        </RouterLink>
      </li>
    </ul>
    <button v-if="!quick && more && !error" class="btn btn-quiet" type="button" :disabled="loading" @click="page++">加载更多</button>
  </section>
</template>

<style scoped>
.record-search { display:grid; gap:12px; min-width:0; }
.record-search-input { display:flex; align-items:center; gap:10px; padding-inline:12px; border:1px solid var(--line); border-radius:10px; background:var(--surface-alt); color:var(--muted); }
.record-search-input:focus-within { border-color:var(--accent); }
.record-search-input input { background:transparent; color:var(--text); border:0; outline:0; width:100%; min-width:0; min-height:46px; padding:0; }
.record-search-filters { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
.record-search-results { display:grid; gap:6px; }
.record-search-result { display:grid; width:100%; padding:.65rem .75rem; min-height:44px; text-align:start; gap:2px; border-radius:9px; overflow-wrap:anywhere; }
.record-search-result:is(:hover,:focus-visible,[aria-selected='true']) { background:var(--accent-soft); color:var(--text); }
.record-search-result p { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; white-space:pre-line; }
.record-search-result .journal-preview { grid-column:1/-1; font-size:14px; line-height:1.55; color:var(--muted); }
</style>
