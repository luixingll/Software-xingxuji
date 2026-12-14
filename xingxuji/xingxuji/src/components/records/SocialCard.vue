<script setup>
import { displayDate } from '../../utils/chinadate.js'
import { CalendarDays, ChevronRight, MapPin, Pencil } from 'lucide-vue-next'
import CategoryLabel from './CategoryLabel.vue'
import PhotoGrid from './PhotoGrid.vue'
import RecordActions from './RecordActions.vue'
import RecordDetailSection from './RecordDetailSection.vue'
import { useRecordPhotos } from './useRecordPhotos.js'

const props = defineProps({ record: { type: Object, required: true }, detail: Boolean, busy: Boolean })
const emit = defineEmits(['edit', 'archive', 'delete', 'view', 'person'])
const { photoView, images, refreshExpiredPhoto } = useRecordPhotos(() => props.record, true,()=>props.detail)
const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' })

function act(action) {
  emit(action, props.record)
}
</script>

<template>
  <article ref="photoView" class="panel social-card min-w-0" :class="{ 'social-detail':detail }">
    <header class="flex items-start justify-between gap-2">
      <div class="social-title min-w-0">
        <h3>
          <button v-if="!detail" class="record-card-open line-clamp-1" type="button" @click="act('view')">{{ record.title }}</button>
          <template v-else>{{ record.title }}</template>
        </h3>
        <CategoryLabel module="social" :record="record" class="social-type"/>
      </div>
      <RecordActions :name="record.title" :busy="busy" :archived="record.is_archived" :detail="detail"
        :copy-content="[record.title,record.feeling,record.content].filter(Boolean).join('\n\n')" @select="act" />
    </header>
    <div class="social-meta muted">
      <span><CalendarDays :size="15" /> <time class="tabular-nums" :datetime="record.record_date">{{ displayDate(record.record_date,record.calendar_date) }}</time></span>
      <span v-if="record.location"><MapPin :size="15" /> {{ record.location }}</span>
    </div>
    <ul v-if="!detail && record.people.length" class="pill-row" aria-label="参与人">
      <li v-for="name in record.people.slice(0,2)" :key="name" class="min-w-0 shrink-0">
        <button class="btn btn-quiet social-touch social-person record-card-interactive" type="button" :aria-label="`查看与${name}的记录`" @click="emit('person', name)">{{ name }}</button>
      </li>
      <li v-if="!detail && record.people.length>2" class="text-xs muted shrink-0">+{{ record.people.length-2 }}</li>
    </ul>
    <p v-if="!detail && record.feeling" class="social-text social-summary">{{ record.feeling }}</p>
    <PhotoGrid v-if="!detail && images.length" class="record-card-interactive" :images="images" preview @image-error="refreshExpiredPhoto" />
    <template v-if="detail">
      <RecordDetailSection v-if="record.people.length" title="与 TA 相聚">
        <ul class="social-people">
          <li v-for="name in record.people" :key="name">
            <button type="button" class="social-person-row" :aria-label="`查看与${name}的记录`" @click="emit('person',name)">
              <span aria-hidden="true">{{ Array.from(name)[0] }}</span><strong>{{ name }}</strong><ChevronRight :size="16" aria-hidden="true" />
            </button>
          </li>
        </ul>
      </RecordDetailSection>
      <RecordDetailSection v-if="record.feeling||record.local_details?.mood||record.local_details?.meetAgain" title="感想">
        <p v-if="record.feeling" class="social-text">{{ record.feeling }}</p>
        <div class="flex flex-wrap gap-2">
          <span v-if="record.local_details?.mood" class="tag">{{ record.local_details.mood }}</span>
          <span v-if="record.local_details?.meetAgain" class="tag">值得再约</span>
        </div>
      </RecordDetailSection>
      <RecordDetailSection v-if="record.content" title="回顾"><p class="social-text">{{ record.content }}</p></RecordDetailSection>
      <RecordDetailSection v-if="record.cost != null" title="花费">
        <p class="social-text tabular-nums">{{ currency.format(record.cost) }}
          <span v-if="record.local_details?.shares" class="muted">· AA {{ record.local_details.shares }} 人 · 人均 {{ currency.format(record.cost/record.local_details.shares) }}</span>
        </p>
      </RecordDetailSection>
      <RecordDetailSection v-if="images.length" title="照片" :count="images.length">
        <PhotoGrid class="record-card-interactive" :images="images" :cols-mobile="2" :cols-desktop="2" :max="Infinity" @image-error="refreshExpiredPhoto" />
      </RecordDetailSection>
      <RecordDetailSection v-if="record.tags.length" title="标签">
        <ul class="flex flex-wrap gap-1" aria-label="标签">
          <li v-for="tag in record.tags" :key="tag" class="tag social-tag">{{ tag }}</li>
        </ul>
      </RecordDetailSection>
      <footer class="detail-edit-bar"><button class="btn btn-primary" type="button" :disabled="busy" @click="act('edit')"><Pencil :size="16" /> 编辑记录</button></footer>
    </template>
  </article>
</template>

<style scoped>
.social-card { position: relative; display: grid; align-content: start; gap:6px; padding: var(--record-card-padding); border-radius:12px; }
.social-detail { padding:16px; gap:12px; border-radius:14px; }
.social-title { display:flex; flex-wrap:wrap; gap:4px 8px; align-items:center; }
.social-card .record-card-open { padding-inline: 0; }
.social-title h3 { font-size:16px; font-weight:650; margin:0; min-width:0; color:var(--heading); overflow-wrap:anywhere; }
.social-detail .social-title h3 { font-size:20px; }
.social-touch { min-height: 44px; min-width: 44px; padding: .35rem .55rem; }
.social-meta, .social-meta span { display: flex; align-items: center; gap: .35rem; }
.social-meta { flex-wrap: wrap; font-size: .8rem; overflow-wrap: anywhere; }
.social-meta svg { flex: none; }
.social-text, .social-person, .social-tag { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.social-summary { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp:1; font-size:13px; }
.social-people { display:grid; gap:6px; padding:0; list-style:none; }
.social-person-row { display:grid; grid-template-columns:40px minmax(0,1fr) auto; align-items:center; gap:10px; min-height:60px; width:100%;
  padding:8px; text-align:start; border:1px solid var(--line); border-radius:12px; background:var(--surface-alt); }
.social-person-row span { display:grid; place-items:center; width:40px; height:40px; border-radius:50%; background:var(--accent-soft); color:var(--accent); }
.social-person-row strong { overflow-wrap:anywhere; }
.social-card:not(.social-detail) .social-person { min-height:28px; min-width:0; font-size:12px; padding:2px 7px; max-width:7em; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.social-type { display: inline-block; max-width: 100%; padding: .15rem .45rem; border-radius: .5rem; font-size: .75rem; overflow-wrap: anywhere; }
.social-type-meal { color: #68563c; background: #f1e7d9; }
.social-type-meet { color: #4d6556; background: #e2ece4; }
.social-type-call { color: #4f6071; background: #e4ebf2; }
.social-type-other { color: #65536f; background: #ece4f1; }
</style>
