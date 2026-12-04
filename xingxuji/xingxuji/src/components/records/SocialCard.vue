<script setup>
import { displayDate } from '../../utils/chinadate.js'
import { Archive, ArchiveRestore, CalendarDays, MapPin, Pencil, Trash2 } from 'lucide-vue-next'
import './recordDialog.css'
import { socialTypeLabel } from '../../lib/socialRecords.js'
import PhotoGrid from './PhotoGrid.vue'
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
  <article ref="photoView" class="panel social-card overflow-hidden min-w-0">
    <header class="flex items-start justify-between gap-2">
      <div class="min-w-0">
        <h3>
          <button v-if="!detail" class="text-button record-card-open social-touch" type="button" @click="act('view')">{{ record.title }}</button>
          <template v-else>{{ record.title }}</template>
        </h3>
        <span :class="`social-type social-type-${record.type}`">{{ socialTypeLabel(record) }}</span>
      </div>
      <div class="social-actions record-card-interactive">
        <button class="btn btn-quiet record-action-button" type="button" :aria-label="`编辑 ${record.title}`" title="编辑" :disabled="busy" @click="act('edit')"><Pencil :size="16" aria-hidden="true" /></button>
        <button class="btn btn-quiet record-action-button" type="button" :aria-label="`${record.is_archived ? '取消归档' : '归档'} ${record.title}`"
          :title="record.is_archived ? '取消归档' : '归档'" :disabled="busy" @click="act('archive')">
          <ArchiveRestore v-if="record.is_archived" :size="16" aria-hidden="true" /><Archive v-else :size="16" aria-hidden="true" />
        </button>
        <button class="btn btn-quiet record-action-button record-action-delete" type="button" :aria-label="`删除 ${record.title}`" title="删除" :disabled="busy" @click="act('delete')"><Trash2 :size="16" aria-hidden="true" /></button>
      </div>
    </header>
    <div class="social-meta muted">
      <span><CalendarDays :size="15" /> <time class="tabular-nums" :datetime="record.record_date">{{ displayDate(record.record_date,record.calendar_date) }}</time></span>
      <span v-if="record.location"><MapPin :size="15" /> {{ record.location }}</span>
    </div>
    <ul v-if="record.people.length" class="flex flex-wrap gap-1" aria-label="参与人">
      <li v-for="name in record.people" :key="name" class="min-w-0">
        <button class="btn btn-quiet social-touch social-person record-card-interactive" type="button" :aria-label="`查看与${name}的记录`" @click="emit('person', name)">{{ name }}</button>
      </li>
    </ul>
    <PhotoGrid v-if="images.length" class="record-card-interactive" :images="images" :preview="!detail" :max="Infinity" @image-error="refreshExpiredPhoto" />
    <p v-if="record.feeling" class="social-text" :class="{ 'social-summary': !detail }">{{ record.feeling }}</p>
    <template v-if="detail">
      <p v-if="record.content" class="social-text muted">{{ record.content }}</p>
      <p v-if="record.cost != null" class="social-text tabular-nums">花费 {{ currency.format(record.cost) }}</p>
      <ul v-if="record.tags.length" class="flex flex-wrap gap-1" aria-label="标签">
        <li v-for="tag in record.tags" :key="tag" class="tag social-tag">{{ tag }}</li>
      </ul>
    </template>
  </article>
</template>

<style scoped>
.social-card { position: relative; display: grid; align-content: start; gap: .6rem; padding: var(--record-card-padding); }
.social-card .record-card-open { padding-inline: 0; }
.social-card h3 { font-family: var(--serif); font-size: 1.2rem; font-weight: 700; margin: 0 0 .25rem; overflow-wrap: anywhere; }
.social-touch { min-height: 44px; min-width: 44px; padding: .35rem .55rem; }
.social-meta, .social-meta span, .social-actions { display: flex; align-items: center; gap: .35rem; }
.social-actions { flex-shrink: 0; }
.social-meta { flex-wrap: wrap; font-size: .8rem; overflow-wrap: anywhere; }
.social-meta svg { flex: none; }
.social-text, .social-person, .social-tag { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.social-summary { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
.social-type { display: inline-block; max-width: 100%; padding: .15rem .45rem; border-radius: .5rem; font-size: .75rem; overflow-wrap: anywhere; }
.social-type-meal { color: #68563c; background: #f1e7d9; }
.social-type-meet { color: #4d6556; background: #e2ece4; }
.social-type-call { color: #4f6071; background: #e4ebf2; }
.social-type-other { color: #65536f; background: #ece4f1; }
</style>
