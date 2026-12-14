<script setup>
import { Pencil } from 'lucide-vue-next'
import PhotoGrid from '../records/PhotoGrid.vue'
import { useRecordPhotos } from '../records/useRecordPhotos.js'
import { diaryMoods, diaryWeathers, diaryWeekday } from '../../lib/diary.js'
import { diaryWeatherIcons } from './diaryIcons.js'
import JournalPreview from './JournalPreview.vue'
import RecordActions from '../records/RecordActions.vue'
import JournalText from '../JournalText.vue'

const props = defineProps({ entry: { type: Object, required: true }, term: { type: String, default: '' }, busy: Boolean, detail: Boolean })
const emit = defineEmits(['view','edit','archive','remove'])
const { photoView, images, refreshExpiredPhoto } = useRecordPhotos(() => ({ kind: 'diary', images: props.entry.images }), true,()=>props.detail)

function act(key) {
  if (key === 'edit') emit('edit',props.entry.entry_date)
  else emit(key === 'delete' ? 'remove' : key,props.entry)
}
</script>

<template>
  <article ref="photoView" class="panel diary-card overflow-hidden min-w-0">
    <header class="diary-card-head">
    <div class="diary-card-meta muted tabular-nums">
      <time :datetime="entry.entry_date">{{ entry.entry_date }}</time>
      <span>{{ diaryWeekday(entry.entry_date) }}</span>
      <span v-if="entry.mood" class="diary-mood" :data-mood="entry.mood" role="img" :aria-label="diaryMoods[entry.mood]" :title="diaryMoods[entry.mood]"></span>
      <span v-if="entry.weather" class="diary-weather">
        <component :is="diaryWeatherIcons[entry.weather]" :size="16" :stroke-width="1.65" aria-hidden="true" /> {{ diaryWeathers[entry.weather] }}
      </span>
    </div>
      <RecordActions :star-key="'diary:'+entry.id" :name="entry.title || entry.entry_date" :busy="busy"
        :archived="entry.is_archived" :detail="detail" :copy-content="entry.content" @select="act" />
    </header>
    <template v-if="detail">
      <h3 v-if="entry.title" class="diary-reader-title">{{ entry.title }}</h3>
      <JournalText v-if="entry.content" :content="entry.content" class="diary-reader" />
    </template>
    <button v-else class="diary-card-open" type="button" :disabled="busy" :aria-label="`查看 ${entry.entry_date} 日记`"
      @click="emit('view', entry.entry_date)">
      <JournalPreview class="diary-card-excerpt" :text="entry.excerpt || entry.title || entry.entry_date" :term="term" />
    </button>
    <PhotoGrid v-if="images.length" class="diary-card-interactive" :images="images" :preview="!detail"
      :cols-mobile="detail?2:3" :cols-desktop="detail?2:3" :max="Infinity" @image-error="refreshExpiredPhoto" />
    <ul v-if="entry.tags.length" class="diary-tags muted" aria-label="标签">
      <li v-for="tag in entry.tags" :key="tag" class="tag">{{ tag }}</li>
    </ul>
    <footer class="diary-card-footer">
      <span class="muted tabular-nums">{{ entry.word_count }} 字</span>
    </footer>
    <footer v-if="detail" class="detail-edit-bar">
      <button type="button" class="btn btn-primary" :disabled="busy" @click="act('edit')"><Pencil :size="16" /> 编辑日记</button>
    </footer>
  </article>
</template>

<style scoped>
.diary-card-head { display:flex; align-items:center; justify-content:space-between; gap:8px; min-width:0; }
.diary-card:has(.diary-reader) .diary-card-head { border-bottom:1px solid var(--line); padding-bottom:6px; }
.diary-card .diary-reader-title { min-width:0; font:650 18px/1.45 var(--serif); }
.diary-reader { width:100%; margin:6px auto; }
.diary-card-open { min-width:0; max-width:100%; }
.diary-card .sheet-trigger { z-index:1; }
</style>
