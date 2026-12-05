<script setup>
import { Pencil } from 'lucide-vue-next'
import { computed } from 'vue'
import { useRecordPhotos } from './useRecordPhotos.js'
import { displayDate } from '../../utils/chinadate.js'
import PhotoGrid from './PhotoGrid.vue'
import RecordActions from './RecordActions.vue'
import JournalText from '../JournalText.vue'
import { essayTitle } from '../../lib/essay.js'
import { diaryWeekday, diaryWordCount } from '../../lib/diary.js'
const props=defineProps({row:{type:Object,required:true},detail:Boolean,trash:Boolean,busy:Boolean})
defineEmits(['edit','archive','delete','restore'])
const {photoView,images,refreshExpiredPhoto}=useRecordPhotos(()=>props.row,true,()=>props.detail)
const customTitle=computed(()=>props.row.title !== essayTitle(props.row.content??''))

</script>

<template>
  <article ref="photoView" class="panel essay-card" :class="{ 'essay-detail':detail }">
    <header class="essay-heading">
      <div class="min-w-0">
        <time class="essay-date text-xs tabular-nums" :datetime="row.record_date">{{ displayDate(row.record_date,row.calendar_date) }}</time>
        <span v-if="detail" class="essay-date text-xs tabular-nums"> · {{ diaryWeekday(row.record_date) }} · {{ diaryWordCount(row.content) }} 字</span>
        <h2 v-if="detail || trash" class="essay-title" :class="{ 'sr-only':detail&&!customTitle }">{{ row.title }}</h2>
        <ul v-if="!detail && row.tags?.length" class="essay-inline-tags" aria-label="标签">
          <li v-for="tag in row.tags.slice(0,3)" :key="tag" class="tag">{{ tag }}</li>
        </ul>
      </div>
      <RecordActions v-if="!trash" :name="row.title" :busy="busy" :archived="row.is_archived" :detail="detail"
        :copy-content="row.content" @select="$emit($event,row)" />
    </header>
    <RouterLink v-if="!detail&&!trash" class="record-card-open essay-prose line-clamp-2" :aria-label="row.title" :to="{name:'essay',params:{id:row.id}}">{{ row.content }}</RouterLink>
    <JournalText v-else-if="detail" :content="row.content" class="essay-body" />
    <p v-else class="essay-prose text-sm leading-relaxed">{{ row.content }}</p>
    <ul v-if="detail&&row.tags?.length" class="flex flex-wrap gap-1" aria-label="标签">
      <li v-for="tag in row.tags" :key="tag" class="tag">{{ tag }}</li>
    </ul>
    <PhotoGrid v-if="!trash&&images.length" class="record-card-interactive" :images="images" :preview="!detail"
      :cols-mobile="detail?2:3" :cols-desktop="detail?2:3" :max="Infinity" @image-error="refreshExpiredPhoto" />
    <button v-if="trash" class="btn btn-quiet min-h-11 justify-self-start" :disabled="busy" @click="$emit('restore',row)">恢复随笔</button>
    <footer v-if="detail" class="detail-edit-bar"><button class="btn btn-primary" :disabled="busy" @click="$emit('edit',row)"><Pencil :size="16" /> 编辑记录</button></footer>
  </article>
</template>

<style scoped>
.essay-card { position:relative; display:grid; min-width:0; gap:5px; padding:var(--record-card-padding); border-radius:12px; }
.essay-detail { padding:16px; gap:12px; }
.essay-detail .essay-heading { border-bottom:1px solid var(--line); padding-bottom:9px; }
.essay-body { margin-inline:auto; width:100%; }
.essay-detail .essay-prose { font-size:16px; line-height:1.8; }
.essay-heading { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.75rem; align-items:center; }
.essay-title { color:var(--heading); font-size:20px; font-weight:650; overflow-wrap:anywhere; }
.essay-inline-tags { display:inline-flex; gap:4px; margin-inline-start:6px; max-width:100%; vertical-align:middle; overflow:hidden; }
.essay-inline-tags .tag { white-space:nowrap; max-width:5em; text-overflow:ellipsis; overflow:hidden; }
.essay-date { color:var(--text-tertiary,var(--muted)); }
.essay-prose { color:var(--text); font-weight:400; font-style:normal; white-space:pre-wrap; overflow-wrap:anywhere; }
</style>
