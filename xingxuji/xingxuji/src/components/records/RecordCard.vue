<script setup>
import CategoryLabel from './CategoryLabel.vue'
import { displayDate } from '../../utils/chinadate.js'
import { computed } from 'vue'
import { CalendarDays, Pencil, Star, StarHalf } from 'lucide-vue-next'
import { recordKinds } from './recordKinds.js'
import { recordStatus, recordStatuses, sameArtwork, travelExpenseTypes, travelTotal } from '../../lib/wanxiang.js'
import { formatDuration } from '../../utils/format.js'
import { useRecordPhotos } from './useRecordPhotos.js'
import PhotoGrid from './PhotoGrid.vue'
import RecordArtwork from './RecordArtwork.vue'
import RecordActions from './RecordActions.vue'
import RecordDetailSection from './RecordDetailSection.vue'
import { recordMetadata } from '../../lib/recordMetadata.js'
import { parseDate } from '../../lib/dates.js'

const props = defineProps({
  kind: { type: String, required: true },
  entry: { type: Object, required: true },
  busy: { type: Boolean, default: false },
  detail: { type: Boolean, default: false },
})
defineEmits(['edit', 'archive', 'delete', 'view'])

const item = computed(() => recordKinds[props.kind])
const payload = computed(() => props.entry.payload ?? {})
const status = computed(()=>recordStatus(props.kind,props.entry.status))
const labels = computed(()=>recordStatuses[props.kind])
const progress = computed(()=>Math.min(100,Math.max(0,Number(payload.value.progress)||0)))
const { photoView, images, refreshExpiredPhoto } = useRecordPhotos(()=>props.entry,true,()=>props.detail)
const hasArtwork = computed(()=>props.kind === 'book' || props.kind === 'movie')
const artworkLabel = computed(()=>props.kind === 'movie' ? '影片海报' : '图书封面')
const artwork = computed(() => {
  if (!hasArtwork.value) return null
  const managed = images.value.find(photo=>sameArtwork(photo,payload.value.artwork_file))
  if (managed) return managed
  const url = props.kind === 'movie' ? props.entry.poster_url ?? payload.value.poster_url
    : props.entry.cover_url ?? payload.value.cover_url
  return url ? { url } : null
})
const gallery = computed(() => images.value.filter(photo=>!hasArtwork.value
  || (!sameArtwork(photo,payload.value.artwork_file) && (photo.path || photo.url !== artwork.value?.url))))
const planned = computed(()=>status.value==='planned')
const wanted = computed(()=>status.value==='wishlist')
const dates = computed(()=>wanted.value ? payload.value.plan_date : props.entry.record_date)
const bookListDate = computed(() => props.entry.end_date
  ? { date:props.entry.end_date, calendar:payload.value.end_calendar_date, label:'读完' }
  : { date:dates.value, calendar:payload.value.calendar_date, label:'开始' })
const money = new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'})
const tripDays = computed(() => props.entry.end_date && dates.value
  ? Math.max(1,Math.round((parseDate(props.entry.end_date)-parseDate(dates.value))/86400000)+1) : 0)
const pace = computed(() => payload.value.distance > 0 && props.entry.duration_sec > 0
  ? { minutes:(props.entry.duration_sec/60/payload.value.distance).toFixed(1),
    speed:(payload.value.distance/(props.entry.duration_sec/3600)).toFixed(1) } : null)
const extras = computed(() => recordMetadata[props.kind].filter(({key}) =>
  !['quote','quote_page','start_time','end_time','total_pages','film_year','book_url'].includes(key) && payload.value[key]!=null && payload.value[key]!==''))
const bookUrl = computed(() => {
  try { const url=new URL(payload.value.book_url); return /^https?:$/.test(url.protocol) ? url.href : '' } catch { return '' }
})
const expenseTotal = computed(()=>travelTotal(payload.value.expenses))
const dedupedGallery = computed(() => {
  const seen = new Set()
  return gallery.value.filter(photo=>{
    const key=photo.fileId || photo.path || photo.url
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
})
</script>

<template>
  <article ref="photoView" class="record-card panel" :class="[`card-${kind}`,detail?'record-card-detail':'record-card-compact']">
    <div class="record-heading">
      <RecordArtwork v-if="hasArtwork" class="record-card-interactive record-cover" :tall="true" :detail="detail"
        :photo="artwork" :label="artworkLabel" :icon="item.icon" @image-error="refreshExpiredPhoto" />
      <div class="record-title">
        <div class="record-title-row">
          <component :is="detail ? 'h2' : 'h3'">
            <button v-if="!detail" class="record-card-open record-compact-title" type="button" @click="$emit('view')">{{ entry.title }}</button>
            <template v-else>{{ entry.title }}</template>
          </component>
          <CategoryLabel :module="kind" :record="entry" class="tag"/>
          <span v-if="labels" class="tag">{{ labels[status] }}</span>
          <span v-if="detail && kind === 'movie' && payload.rewatch === true" class="tag">重看</span>
          <span v-if="entry.is_archived && detail" class="tag archived-tag">已归档</span>
        </div>
        <p v-if="kind === 'book' && (payload.author || payload.publisher)" class="muted" :class="{ 'line-clamp-1':!detail }">{{ [payload.author,payload.publisher].filter(Boolean).join(' · ') }}</p>
        <p v-if="kind==='movie' && (payload.director || payload.film_year)" class="muted line-clamp-1">{{ [payload.director,payload.film_year].filter(Boolean).join(' · ') }}</p>
        <p v-if="kind==='trip' && !detail && payload.companions" class="muted line-clamp-1">同行人 {{ payload.companions }}</p>
        <p v-if="!detail && kind==='book' && bookListDate.date" class="record-date muted">
          <span>{{ bookListDate.label }}</span>
          <time :datetime="bookListDate.date">{{ displayDate(bookListDate.date,bookListDate.calendar) }}</time>
        </p>
        <p v-else-if="dates && (detail || !hasArtwork || kind==='movie'&&!payload.director)" class="record-date muted">
          <CalendarDays :size="14" aria-hidden="true" />
          <span v-if="kind === 'book'">开始</span>
          <span v-if="planned || wanted">计划</span>
          <time :datetime="dates">{{ displayDate(dates, payload.calendar_date) }}</time>
          <template v-if="entry.end_date">
            <span>{{ kind === 'book' ? '／ 读完' : '至' }}</span>
            <time :datetime="entry.end_date">{{ !detail && kind==='trip' && dates.slice(0,4)===entry.end_date.slice(0,4)
              && payload.end_calendar_date?.date_type!=='lunar' ? entry.end_date.slice(5) : displayDate(entry.end_date,payload.end_calendar_date) }}</time>
          </template>
          <span v-if="kind==='trip' && tripDays>0">{{ tripDays }} 天 {{ tripDays-1 }} 晚</span>
          <span v-else-if="kind==='trip' && payload.return_unknown">返程未定</span>
          <span v-if="kind==='exercise' && payload.start_time">{{ payload.start_time }}</span>
        </p>
        <div v-if="kind === 'book'" class="record-progress">
          <progress :value="progress" max="100" aria-label="阅读进度"></progress>
          <span class="muted tabular-nums">{{ progress }}%</span>
        </div>
        <p v-if="detail && kind==='book' && payload.total_pages" class="muted tabular-nums">
          {{ payload.pages_read!=null ? `已读 ${payload.pages_read} / ${payload.total_pages} 页` : `共 ${payload.total_pages} 页` }}
        </p>
        <div v-if="(kind === 'book' || kind === 'movie') && payload.rating" class="record-rating" role="img" :aria-label="`${payload.rating} 星，满分 5 星`">
          <component :is="score-payload.rating===.5 ? StarHalf : Star" v-for="score in 5" :key="score" :size="13"
            :class="{ rated:score<=payload.rating, 'half-rated':score-payload.rating===.5 }" aria-hidden="true" />
          <span v-if="detail" class="tabular-nums">{{ payload.rating }} / 5</span>
        </div>
        <p v-if="!detail && hasArtwork && entry.notes" class="muted line-clamp-1">{{ entry.notes }}</p>
      </div>
      <RecordActions :name="entry.title" :busy="busy" :archived="entry.is_archived" :detail="detail"
        :copy-content="[entry.title,payload.itinerary,entry.notes].filter(Boolean).join('\n\n')" @select="$emit($event)" />
    </div>

    <dl v-if="kind === 'exercise'" class="exercise-metrics" :class="{ 'quick-metrics':detail }">
      <div>
        <dt>时长</dt>
        <dd class="tabular-nums">{{ formatDuration(entry.duration_sec).text }}</dd>
      </div>
      <div v-if="payload.distance > 0">
        <dt>距离</dt>
        <dd>{{ payload.distance }} 公里</dd>
      </div>
      <div v-if="payload.calories != null">
        <dt>热量</dt>
        <dd>{{ payload.calories }} 千卡</dd>
      </div>
    </dl>
    <template v-if="detail">
      <p v-if="pace" class="pace-line muted tabular-nums">配速 {{ pace.minutes }} 分／公里 · 平均速度 {{ pace.speed }} 公里／时</p>
      <dl v-if="kind==='trip'" class="quick-metrics exercise-metrics">
        <div v-if="payload.companions"><dt>同行人</dt><dd>{{ payload.companions }}</dd></div>
        <div v-if="payload.expenses?.length"><dt>{{ planned?'预算':'花费' }}</dt><dd>{{ money.format(expenseTotal) }}</dd></div>
        <div v-if="dedupedGallery.length"><dt>照片</dt><dd>{{ dedupedGallery.length }} 张</dd></div>
      </dl>
      <RecordDetailSection v-if="kind==='trip' && payload.itinerary" :title="planned?'期待简述':'行程'">
        <p class="record-prose">{{ payload.itinerary }}</p>
      </RecordDetailSection>
      <RecordDetailSection v-if="kind==='trip' && payload.expenses?.length" :title="planned?'分项预算':'分项花费'">
        <ul class="expense-breakdown">
          <li v-for="(row,index) in payload.expenses" :key="index" class="tabular-nums">
            <span>{{ row.name || travelExpenseTypes[row.category] }}<template v-if="row.note"> · {{ row.note }}</template></span>
            <strong>{{ money.format(row.amount) }}</strong>
            <progress v-if="row.category!=='other'" :value="Number(row.amount)" :max="expenseTotal || 1" :aria-label="row.name || travelExpenseTypes[row.category]"/>
          </li>
        </ul>
      </RecordDetailSection>
      <RecordDetailSection v-if="planned && payload.packing_list?.length" title="准备物品清单">
        <ul class="grid gap-1"><li v-for="(row,index) in payload.packing_list" :key="index">{{ row.checked?'✓':'○' }} {{ row.name }}</li></ul>
      </RecordDetailSection>
      <RecordDetailSection v-if="entry.notes || payload.quote" :title="kind==='book'?'书摘与笔记':wanted?'期待点':kind==='movie'?'观后感':kind==='trip'?'感想':'备注'">
        <blockquote v-if="payload.quote" class="detail-quote">{{ payload.quote }}
          <cite v-if="payload.quote_page">第 {{ payload.quote_page }} 页</cite>
        </blockquote>
        <p v-if="entry.notes" class="record-prose">{{ entry.notes }}</p>
      </RecordDetailSection>
      <RecordDetailSection v-if="dedupedGallery.length" :title="kind==='movie'?'剧照':kind==='exercise'?'运动照片':kind==='trip'?'旅行照片':'图片'"
        :count="dedupedGallery.length">
        <PhotoGrid class="record-card-interactive" :images="dedupedGallery" :cols-mobile="2" :cols-desktop="2" :max="Infinity" @image-error="refreshExpiredPhoto" />
      </RecordDetailSection>
      <RecordDetailSection v-if="extras.length || payload.translator || payload.actors?.length || bookUrl" title="补充信息">
        <dl class="detail-data">
          <template v-if="payload.translator"><dt>译者</dt><dd>{{ payload.translator }}</dd></template>
          <template v-if="Array.isArray(payload.actors)&&payload.actors.length"><dt>演员</dt><dd>{{ payload.actors.join('、') }}</dd></template>
          <template v-for="field in extras" :key="field.key"><dt>{{ field.label }}</dt><dd>{{ payload[field.key] }}</dd></template>
          <template v-if="bookUrl"><dt>书籍链接</dt><dd><a :href="bookUrl" target="_blank" rel="noopener noreferrer">{{ bookUrl }}</a></dd></template>
        </dl>
      </RecordDetailSection>
      <RecordDetailSection v-if="entry.tags?.length" title="标签">
        <ul class="tag-list" aria-label="标签"><li v-for="tag in entry.tags" :key="tag" class="tag">{{ tag }}</li></ul>
      </RecordDetailSection>
    </template>
    <template v-else>
      <p v-if="!hasArtwork && (payload.itinerary || entry.notes)" class="record-prose record-card-excerpt">{{ payload.itinerary || entry.notes }}</p>
      <PhotoGrid v-if="dedupedGallery.length" class="record-card-interactive" :images="dedupedGallery" preview
        @image-error="refreshExpiredPhoto" />
    </template>
    <footer v-if="detail" class="detail-edit-bar">
      <button type="button" class="btn btn-primary" :disabled="busy" @click="$emit('edit')"><Pencil :size="16" /> 编辑记录</button>
    </footer>
  </article>
</template>

<style scoped>
.record-card {
  position: relative;
  display: grid;
  gap: 0.85rem;
  min-width: 0;
  padding: var(--record-card-padding);
}
.record-card-compact { gap:6px; border-radius:12px; }
.record-card-detail { padding:16px; border-radius:14px; }
.record-heading {
  display: flex;
  flex-wrap: nowrap;
  align-items: flex-start;
  gap: 0.65rem 0.8rem;
  min-width: 0;
}
.record-title { flex: 1; min-width:0; }
.record-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0.55rem;
}
.record-title :is(h2, h3) {
  margin: 0;
  font-family: var(--serif);
  font-size: 1.2rem;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.record-title h3 { min-width:0; font:650 16px/1.35 var(--sans); color:var(--heading); }
.record-compact-title { display:block; max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.record-card-compact .record-title-row { flex-wrap:nowrap; min-height:21px; }
.record-card-compact .record-title-row .tag { flex:none; padding-inline:6px; font-size:11px; white-space:nowrap; }
.record-card-compact .record-title p { font-size:12px; margin:3px 0 0; }
.record-card-compact .record-title p:first-of-type { display:-webkit-box; -webkit-line-clamp:1; -webkit-box-orient:vertical; overflow:hidden; }
.record-card-compact .record-date { display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.record-card-compact .record-date svg { display:none; }
.record-date :is(time,span)+:is(time,span) { margin-inline-start:4px; }
.record-title p { margin: 0.3rem 0 0; font-size: 0.85rem; overflow-wrap: anywhere; }
.record-date { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; }
.record-cover { --record-artwork-width:56px; height:76px; border-radius:8px; }
.record-card-detail .record-cover { --record-artwork-width:72px; height:100px; }
.record-card-compact .record-progress,.record-card-compact .record-rating { margin-top:4px; }
.record-card-compact .record-progress progress { height:4px; }
.record-card-compact .exercise-metrics { gap:6px 14px; }
.record-card-compact .exercise-metrics div { display:flex; gap:4px; align-items:baseline; }
.record-card-compact .exercise-metrics dd { margin:0; }
.record-card-compact .record-prose { font-size:12px; -webkit-line-clamp:1; }
.archived-tag { color: var(--muted); background: var(--surface-alt); }
.record-progress { display: flex; align-items: center; gap: 0.65rem; font-size: 0.83rem; }
.record-progress progress {
  width: min(100%, 16rem);
  height: 0.45rem;
  overflow: hidden;
  appearance: none;
  border: 0;
  border-radius: 999px;
  background: var(--surface-alt);
  accent-color: var(--accent);
}
.record-progress progress::-webkit-progress-bar { background: var(--surface-alt); }
.record-progress progress::-webkit-progress-value { border-radius: 999px; background: var(--accent); }
.record-progress progress::-moz-progress-bar { border-radius: 999px; background: var(--accent); }
.record-rating { display: flex; gap: 0.22rem; color: var(--muted); }
.record-rating .rated { color: #ad7937; fill: currentColor; }
.record-rating .half-rated { color:#ad7937; fill:currentColor; }
.exercise-metrics { display: flex; flex-wrap: wrap; gap: 0.75rem 1.5rem; margin: 0; }
.exercise-metrics dt { color: var(--muted); font-size: 0.78rem; }
.exercise-metrics dd { margin: 0.25rem 0 0; font-size: 0.95rem; font-weight: 600; }
.record-prose { margin: 0; font-size: 0.93rem; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.quick-metrics { display:flex; gap:0; border:1px solid var(--line); background:var(--surface-alt); border-radius:12px; }
.quick-metrics > div { flex:1 1 0; min-width:0; padding:8px; text-align:center; overflow-wrap:anywhere; }
.quick-metrics > div+div { border-inline-start:1px solid var(--line); }
.quick-metrics:empty { display:none; }
.pace-line { font-size:12px; }
.detail-quote { margin:0; padding:10px 12px; border-inline-start:3px solid var(--accent); border-radius:0 10px 10px 0;
  background:var(--surface-alt); white-space:pre-wrap; overflow-wrap:anywhere; }
.detail-quote cite { display:block; font-size:12px; color:var(--muted); margin-top:6px; }
.expense-breakdown { display:grid; gap:8px; padding:0; list-style:none; }
.expense-breakdown li { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 8px; overflow-wrap:anywhere; }
.expense-breakdown progress { grid-column:1/-1; width:100%; height:4px; accent-color:var(--accent); }
.detail-data { display:grid; grid-template-columns:minmax(60px,34%) minmax(0,1fr); gap:6px 10px; margin:0; font-size:13px; overflow-wrap:anywhere; }
.detail-data dt { color:var(--muted); }
.detail-data a { color:var(--accent); text-decoration:underline; }
.tag-list { display: flex; flex-wrap: wrap; gap: 0.35rem; padding: 0; margin: 0; list-style: none; }
.tag-list li { max-width: 100%; overflow-wrap: anywhere; }
</style>
