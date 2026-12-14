<script setup>
import { lockMask, isLocked, lockedNames } from '../lib/privacy.js'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { ChartColumn, ChevronLeft, ChevronRight, Download, ImageDown } from 'lucide-vue-next'
import PageHeader from '../components/PageHeader.vue'
import YearMonthPicker from '../components/records/YearMonthPicker.vue'
import MonthlyReview from '../components/report/MonthlyReview.vue'
import AnnualReview from '../components/report/AnnualReview.vue'
import { periodLabel, summary } from '../components/report/presentation.js'
import { downloadBlob, reportPng } from '../components/report/export.js'
import { localDate } from '../lib/dates.js'
import { moveMonth } from '../lib/review.js'
import { fetchReview, subscribeEntries, user, wishlistStorageKey } from '../repository/index.ts'
import { cachedReview, invalidateReviews } from '../lib/reviewCache.js'

const annual = ref(false)
const month = ref(localDate().slice(0,7))
const start = computed(() => annual.value ? month.value.slice(0,4)+'-01-01' : month.value+'-01')
const title = computed(() => periodLabel(start.value, annual.value))
const key = computed(() => [user.value?.id, annual.value, start.value, lockMask.value].join('/'))
const result = ref(null), error = ref(''), loading = ref(false)
const reportElement = ref(null), dialog = ref(null), imageUrl = ref(''), busy = ref(false), exportError = ref('')
const filename = computed(() => '星序集-回望-'+start.value.slice(0,annual.value ? 4 : 7))
let revision = 0, stop

function mask(report) {
  if (!report || !lockMask.value) return report
  const visible = { ...report, activeDate:null }
  if (isLocked('diary')) {
    visible.activity -= report.diary.count
    visible.diary = { count:0, words:0, average:null, streak:null, moods:{} }
  }
  if (isLocked('wish')) {
    visible.activity -= report.wish.made + report.wish.fulfilled
    visible.wish = { count:0, made:0, fulfilled:0, rate:null, titles:[] }
  }
  visible.activity = Math.max(0, visible.activity)
  return visible
}
async function load(clear = false) {
  if (clear) invalidateReviews()
  const request = ++revision, id = key.value
  error.value = ''
  try {
    const data = await cachedReview(id, () => fetchReview(start.value, annual.value))
    if (request === revision) result.value = { current:mask(data.current), previous:mask(data.previous) }
  } catch (cause) {
    if (request === revision) error.value = cause.message || '暂时无法读取报告。'
  } finally {
    if (request === revision) loading.value = false
  }
}

watch(key, () => {
  result.value = null
  loading.value = true
  exportError.value = ''
  closeImage()
  void load()
}, { immediate: true })

function sharedChange(event) {
  if (event.key === wishlistStorageKey || event.key === null) void load(true)
}
onMounted(() => {
  stop = subscribeEntries(() => load(true))
  window.addEventListener('storage', sharedChange)
})
onUnmounted(() => {
  revision++
  stop?.()
  closeImage()
  window.removeEventListener('storage', sharedChange)
})
function shift(amount) {
  month.value = moveMonth(month.value, annual.value ? amount * 12 : amount).slice(0,7)
}
function closeImage() {
  dialog.value?.close()
  if (imageUrl.value) URL.revokeObjectURL(imageUrl.value)
  imageUrl.value = ''
}
async function generate() {
  if (!reportElement.value || busy.value) return
  const id = key.value
  busy.value = true
  exportError.value = ''
  try {
    const blob = await reportPng(reportElement.value)
    if (!reportElement.value || id !== key.value) return
    imageUrl.value = URL.createObjectURL(blob)
    await nextTick()
    dialog.value.showModal()
  } catch (cause) { exportError.value = cause.message || '图片生成失败。' }
  finally { busy.value = false }
}
function json() {
  const data = { version: 1, period: annual.value ? 'year' : 'month', start: start.value, timeZone: 'Asia/Shanghai', ...result.value }
  downloadBlob(new Blob([JSON.stringify(data,null,2)], { type:'application/json' }), filename.value+'.json')
}
</script>

<template>
  <div class="review-page compact-page tabular-nums">
    <PageHeader compact title="回望" :mark="ChartColumn" />
    <div class="panel review-navigation">
      <div class="review-filters">
        <div class="review-tabs" role="group" aria-label="报告周期">
          <button type="button" :aria-pressed="!annual" @click="annual=false">月度</button>
          <button type="button" :aria-pressed="annual" @click="annual=true">年度</button>
        </div>
        <YearMonthPicker v-model="month" :annual="annual" required />
      </div>
      <div class="review-controls">
        <button class="icon-btn" :aria-label="annual ? '上一年' : '上个月'" @click="shift(-1)"><ChevronLeft :size="18" /></button>
        <strong>{{ title }}</strong>
        <button class="icon-btn" :aria-label="annual ? '下一年' : '下个月'" @click="shift(1)"><ChevronRight :size="18" /></button>
      </div>
    </div>
    <p v-if="lockMask" class="muted">{{ lockedNames }}已锁定，相关统计已隐藏。</p>
    <p v-if="error" role="alert" class="status-error">{{ error }} <button class="btn btn-quiet" @click="load(true)">重试</button></p>
    <p v-else-if="loading" role="status" class="muted">正在整理记录…</p>
    <template v-else-if="result">
      <div ref="reportElement" class="review-sheet">
        <header class="review-lede"><h2>{{ title }} · {{ annual ? '年度报告' : '月度简述' }}</h2>
          <p v-if="result.current.activity">{{ summary(result.current, annual) }}</p></header>
        <p v-if="!result.current.activity" class="panel empty-state">{{ annual ? '这一年还没有记录，写一条就有了' : '这个月还没有记录，写一条就有了' }}</p>
        <AnnualReview v-else-if="annual" :report="result.current" :previous="result.previous" :start="start" />
        <MonthlyReview v-else :report="result.current" :previous="result.previous" />
      </div>
      <footer class="review-actions">
        <button v-if="!annual" class="btn btn-quiet" @click="annual=true">查看年度报告 <ChevronRight :size="15" /></button>
        <button class="btn btn-quiet" :disabled="busy" @click="generate"><ImageDown :size="16" />{{ busy ? '生成中…' : '生成图片' }}</button>
        <button class="btn btn-quiet" @click="json"><Download :size="16" />导出数据</button>
      </footer>
      <p v-if="exportError" class="status-error" role="alert">{{ exportError }}</p>
    </template>
    <dialog ref="dialog" class="panel review-preview" @cancel.prevent="closeImage">
      <div class="review-actions"><a :href="imageUrl || undefined" :download="filename+'.png'" class="btn btn-primary">保存 PNG</a>
        <button class="btn btn-quiet" @click="closeImage">关闭</button></div>
      <img v-if="imageUrl" :src="imageUrl" alt="带有星序集水印的回望报告，可长按保存" />
    </dialog>
  </div>
</template>

<style>
.review-page,.review-sheet { display:grid; gap:14px; min-width:0; }
.review-controls,.review-tabs,.review-actions,.review-highlights,.review-tags { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
.review-filters { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:end; gap:8px 12px; }
.review-navigation { padding:10px; display:grid; gap:8px; }
.review-tabs { flex-wrap:nowrap; gap:2px; padding:3px; border-radius:10px; border:1px solid var(--line); background:var(--surface-alt); }
.review-tabs button { min-height:44px; padding:0 12px; border-radius:7px; white-space:nowrap; }
.review-tabs button[aria-pressed="true"] { background:var(--accent-soft); color:var(--accent); font-weight:650; }
.review-controls .icon-btn { min-width:44px; min-height:44px; }
.review-controls { gap:6px; justify-content:space-between; padding-top:5px; border-top:1px solid var(--line); }
.review-controls strong { min-width:8em; text-align:center; }
.review-lede { border-inline-start:3px solid var(--chart); padding:9px 12px; background:var(--accent-soft); border-radius:0 12px 12px 0; }
.review-lede h2 { font:650 1.2rem/1.5 var(--serif); }
.review-lede p { margin-top:3px; color:var(--muted); }
.review-numbers { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:8px; }
.review-number,.review-block { padding:clamp(10px,1.6vw,22px); overflow:hidden; overflow-wrap:anywhere; }
.review-number { display:flex; flex-direction:column; gap:3px; }
.review-number h3,.review-number small,.review-block dt { color:var(--muted); }
.review-number h3 { font-size:.85rem; }
.review-number strong { font:650 clamp(1rem,1.65vw,1.4rem)/1.45 var(--serif); }
.review-number small { font-size:.73rem; line-height:1.5; }
.review-empty { color:var(--muted); background:var(--surface-alt); }
.review-block h3 { font:650 1.06rem/1.5 var(--serif); margin-bottom:8px; }
.review-sections { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.review-block dl { display:grid; grid-template-columns:auto minmax(0,1fr); gap:5px 12px; }
.review-block dd { text-align:right; }
.review-block h4 { margin-top:12px; font-weight:600; }
.fulfilled-titles { padding-inline-start:1.25rem; list-style:decimal; }
.review-highlights { gap:3px 18px; font-size:.84rem; color:var(--muted); }
.review-highlights b { font-weight:550; color:var(--text); }
.review-compare { width:100%; text-align:left; font-size:.86rem; }
.review-compare tr { border-bottom:1px solid var(--line); }
.review-compare th,.review-compare td { padding:4px; }
.review-actions .btn { min-height:44px; }
.review-preview { margin:auto; padding:14px; max-width:min(720px,94vw); max-height:90dvh; overflow:auto; color:var(--text); }
.review-preview .review-actions { background:var(--surface); padding-block:4px; }
.review-preview img { max-width:100%; height:auto; }
.review-preview::backdrop { background:#211c2c88; }
@media(max-width:760px) {
  .review-numbers { grid-template-columns:repeat(2,minmax(0,1fr)); }
  .review-number:last-child { grid-column:1/-1; }
  .review-sections { grid-template-columns:minmax(0,1fr); }
  .review-sheet .chart-canvas { height:145px; }
  .review-page,.review-sheet { gap:10px; }
}
</style>
