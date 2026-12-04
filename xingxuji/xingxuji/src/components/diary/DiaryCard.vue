<script setup>
import { ArrowUpRight } from 'lucide-vue-next'
import PhotoGrid from '../records/PhotoGrid.vue'
import { useRecordPhotos } from '../records/useRecordPhotos.js'
import { diaryMoods, diaryWeathers, diaryWeekday } from '../../lib/diary.js'
import { diaryWeatherIcons } from './diaryIcons.js'
import DiaryHighlight from './DiaryHighlight.vue'

const props = defineProps({ entry: { type: Object, required: true }, term: { type: String, default: '' }, busy: Boolean, detail: Boolean })
const emit = defineEmits(['view','edit','archive','remove'])
const { photoView, images, refreshExpiredPhoto } = useRecordPhotos(() => ({ kind: 'diary', images: props.entry.images }), true,()=>props.detail)
</script>

<template>
  <article ref="photoView" class="panel diary-card overflow-hidden min-w-0">
    <div class="diary-card-meta muted tabular-nums">
      <time :datetime="entry.entry_date">{{ entry.entry_date }}</time>
      <span>{{ diaryWeekday(entry.entry_date) }}</span>
      <span v-if="entry.mood" class="diary-mood" :data-mood="entry.mood" role="img" :aria-label="diaryMoods[entry.mood]" :title="diaryMoods[entry.mood]"></span>
      <span v-if="entry.weather" class="diary-weather">
        <component :is="diaryWeatherIcons[entry.weather]" :size="16" :stroke-width="1.65" aria-hidden="true" /> {{ diaryWeathers[entry.weather] }}
      </span>
    </div>
    <h3>
      <template v-if="detail">{{ entry.title || entry.entry_date }}</template>
      <button v-else class="diary-card-open diary-touch" type="button" :disabled="busy" :aria-label="`查看 ${entry.entry_date} 日记`"
        @click="emit('view', entry.entry_date)">
        <span><DiaryHighlight :text="entry.title || entry.entry_date" :term="term" /></span>
        <ArrowUpRight :size="18" aria-hidden="true" />
      </button>
    </h3>
    <p v-if="detail && entry.content" class="whitespace-pre-wrap break-words">{{ entry.content }}</p>
    <p v-else-if="entry.excerpt" class="diary-card-excerpt muted"><DiaryHighlight :text="entry.excerpt" :term="term" /></p>
    <PhotoGrid v-if="images.length" class="diary-card-interactive" :images="images" :preview="!detail" :max="Infinity" @image-error="refreshExpiredPhoto" />
    <ul v-if="entry.tags.length" class="diary-tags muted" aria-label="标签">
      <li v-for="tag in entry.tags" :key="tag" class="tag">{{ tag }}</li>
    </ul>
    <footer class="diary-card-footer diary-card-interactive">
      <span class="muted tabular-nums">{{ entry.word_count }} 字</span>
      <div class="flex flex-wrap gap-1">
        <button type="button" class="btn btn-quiet diary-touch" :disabled="busy" @click="emit('edit', entry.entry_date)">编辑</button>
        <button type="button" class="btn btn-quiet diary-touch" :disabled="busy" @click="emit('archive', entry)">
          {{ entry.is_archived ? '取消归档' : '归档' }}
        </button>
        <button type="button" class="btn btn-quiet diary-touch" :disabled="busy" @click="emit('remove', entry)">删除</button>
      </div>
    </footer>
  </article>
</template>
