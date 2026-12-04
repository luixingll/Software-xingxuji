<script setup>
import './recordDialog.css'
import { displayDate } from '../../utils/chinadate.js'
import { computed } from 'vue'
import { Archive, ArchiveRestore, CalendarDays, Pencil, Star, Trash2 } from 'lucide-vue-next'
import { recordKinds } from './recordKinds.js'
import { recordStatus, recordStatuses, sameArtwork, travelExpenseTypes, travelTotal } from '../../lib/wanxiang.js'
import { formatDuration } from '../../utils/format.js'
import { useRecordPhotos } from './useRecordPhotos.js'
import PhotoGrid from './PhotoGrid.vue'
import RecordArtwork from './RecordArtwork.vue'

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
const money = new Intl.NumberFormat('zh-CN',{style:'currency',currency:'CNY'})
</script>

<template>
  <article ref="photoView" class="record-card panel overflow-hidden" :class="`card-${kind}`">
    <div class="record-heading">
      <RecordArtwork v-if="hasArtwork && !detail" class="record-card-interactive" :class="{ 'book-cover':kind==='book' }"
        :photo="artwork" :label="artworkLabel" :icon="item.icon" @image-error="refreshExpiredPhoto" />
      <div class="record-title">
        <div class="record-title-row">
          <component :is="detail ? 'h2' : 'h3'">
            <button v-if="!detail" class="text-button record-card-open min-h-11" type="button" @click="$emit('view')">{{ entry.title }}</button>
            <template v-else>{{ entry.title }}</template>
          </component>
          <span v-if="labels" class="tag">{{ labels[status] }}</span>
          <span v-if="kind === 'movie' && payload.rewatch === true" class="tag">二刷</span>
          <span v-if="entry.is_archived" class="tag archived-tag">已归档</span>
        </div>
        <p v-if="kind === 'book' && payload.author" class="muted">{{ payload.author }}</p>
        <p v-if="kind === 'movie' && payload.director" class="muted">导演 {{ payload.director }}</p>
        <p v-if="kind === 'trip' && payload.companions" class="muted">同行人 {{ payload.companions }}</p>
        <p v-if="dates" class="record-date muted">
          <CalendarDays :size="14" aria-hidden="true" />
          <span v-if="kind === 'book'">开始</span>
          <span v-if="planned || wanted">计划</span>
          <time :datetime="dates">{{ displayDate(dates, payload.calendar_date) }}</time>
          <template v-if="entry.end_date">
            <span>{{ kind === 'book' ? '／ 读完' : '至' }}</span>
            <time :datetime="entry.end_date">{{ displayDate(entry.end_date, entry.payload?.end_calendar_date) }}</time>
          </template>
        </p>
      </div>
      <div class="record-actions record-card-interactive">
        <button type="button" class="btn btn-quiet record-action-button" :aria-label="`编辑 ${entry.title}`" title="编辑" :disabled="busy" @click="$emit('edit')">
          <Pencil :size="16" aria-hidden="true" />
        </button>
        <button type="button" class="btn btn-quiet record-action-button" :aria-label="`${entry.is_archived ? '恢复' : '归档'} ${entry.title}`"
          :title="entry.is_archived ? '恢复' : '归档'" :disabled="busy" @click="$emit('archive')">
          <ArchiveRestore v-if="entry.is_archived" :size="16" aria-hidden="true" />
          <Archive v-else :size="16" aria-hidden="true" />
        </button>
        <button type="button" class="btn btn-quiet record-action-button record-action-delete" :aria-label="`删除 ${entry.title}`" title="删除" :disabled="busy" @click="$emit('delete')">
          <Trash2 :size="16" aria-hidden="true" />
        </button>
      </div>
    </div>

    <dl v-if="detail && (kind==='book' || kind==='movie')" class="exercise-metrics">
      <div v-if="payload.translator"><dt>译者</dt><dd>{{ payload.translator }}</dd></div>
      <div v-if="payload.publisher"><dt>出版社</dt><dd>{{ payload.publisher }}</dd></div>
      <div v-if="Array.isArray(payload.actors) && payload.actors.length"><dt>演员</dt><dd>{{ payload.actors.join('、') }}</dd></div>
    </dl>
    <RecordArtwork v-if="hasArtwork && detail" class="record-artwork-detail" :photo="artwork" :label="artworkLabel" detail
      :icon="item.icon" @image-error="refreshExpiredPhoto" />
    <div v-if="kind === 'book'" class="record-progress">
      <progress :value="progress" max="100" aria-label="阅读进度"></progress>
      <span class="muted">{{ progress }}%</span>
    </div>
    <div v-if="(kind === 'book' || kind === 'movie') && payload.rating" class="record-rating" role="img" :aria-label="`${payload.rating} 星，满分 5 星`">
      <Star v-for="score in 5" :key="score" :size="15" :class="{ rated: score <= payload.rating }" aria-hidden="true" />
    </div>

    <dl v-if="kind === 'exercise'" class="exercise-metrics">
      <div>
        <dt>时长</dt>
        <dd class="tabular-nums">{{ formatDuration(entry.duration_sec).text }}</dd>
      </div>
      <div v-if="payload.distance != null">
        <dt>距离</dt>
        <dd>{{ payload.distance }} 公里</dd>
      </div>
      <div v-if="payload.calories != null">
        <dt>热量</dt>
        <dd>{{ payload.calories }} 千卡</dd>
      </div>
    </dl>
    <p v-if="kind === 'trip' && payload.itinerary" class="record-prose" :class="{'record-card-excerpt':!detail}">
      <span class="prose-label">{{ planned?'期待简述':'行程' }}</span>{{ payload.itinerary }}
    </p>
    <p v-if="entry.notes && (detail || !payload.itinerary)" class="record-prose" :class="{'record-card-excerpt':!detail}">{{ entry.notes }}</p>
    <section v-if="kind==='trip' && payload.expenses?.length" class="grid gap-2">
      <p class="record-prose tabular-nums"><span class="prose-label">{{ planned?'预估预算':'总花费' }}</span>{{ money.format(travelTotal(payload.expenses)) }}</p>
      <ul v-if="detail" class="grid gap-1">
        <li v-for="(row,index) in payload.expenses" :key="index" class="tabular-nums">
          {{ travelExpenseTypes[row.category] }} · {{ money.format(row.amount) }}<span v-if="row.note"> · {{ row.note }}</span>
        </li>
      </ul>
    </section>
    <section v-if="detail && planned && payload.packing_list?.length" class="grid gap-1">
      <h3 class="prose-label">准备物品清单</h3>
      <ul class="grid gap-1">
        <li v-for="(row,index) in payload.packing_list" :key="index">{{ row.checked?'✓':'○' }} {{ row.name }}</li>
      </ul>
    </section>
    <PhotoGrid v-if="gallery.length" class="record-card-interactive" :images="gallery" :preview="!detail" :cols-desktop="kind === 'trip' ? 4 : 3" :max="Infinity"
      @image-error="refreshExpiredPhoto" />
    <div v-if="detail && entry.tags?.length" class="record-footer">
      <ul v-if="entry.tags?.length" class="tag-list" aria-label="标签">
        <li v-for="tag in entry.tags" :key="tag" class="tag">{{ tag }}</li>
      </ul>
    </div>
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
.record-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.65rem 0.8rem;
  min-width: 0;
}
.record-title { flex: 1; min-width: min(100%, 9rem); }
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
.record-title p { margin: 0.3rem 0 0; font-size: 0.85rem; overflow-wrap: anywhere; }
.record-date { display: flex; flex-wrap: wrap; align-items: center; gap: 0.35rem; }
.book-cover { --record-artwork-width: 3.25rem; }
.record-artwork-detail { --record-artwork-width: min(100%, 12rem); }
.record-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 0.15rem; margin-left: auto; }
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
.exercise-metrics { display: flex; flex-wrap: wrap; gap: 0.75rem 1.5rem; margin: 0; }
.exercise-metrics dt { color: var(--muted); font-size: 0.78rem; }
.exercise-metrics dd { margin: 0.25rem 0 0; font-size: 0.95rem; font-weight: 600; }
.record-prose { margin: 0; font-size: 0.93rem; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.prose-label { display: inline-block; margin-right: 0.55rem; color: var(--muted); font-weight: 600; }
.tag-list { display: flex; flex-wrap: wrap; gap: 0.35rem; padding: 0; margin: 0; list-style: none; }
.tag-list li { max-width: 100%; overflow-wrap: anywhere; }
.record-footer { display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem; }
</style>
