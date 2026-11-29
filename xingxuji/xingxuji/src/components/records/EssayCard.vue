<script setup>
import { useRecordPhotos } from './useRecordPhotos.js'
import { displayDate } from '../../utils/chinadate.js'
import PhotoGrid from './PhotoGrid.vue'
const props=defineProps({row:{type:Object,required:true},detail:Boolean,trash:Boolean,busy:Boolean})
defineEmits(['edit','archive','delete','restore'])
const {photoView,images,refreshExpiredPhoto}=useRecordPhotos(()=>props.row,true)
</script>

<template>
  <article ref="photoView" class="panel essay-card">
    <header class="flex gap-2 justify-between flex-wrap">
      <h2 v-if="detail || trash" class="essay-title">{{ row.title }}</h2>
      <h2 v-else class="essay-title"><RouterLink class="text-button record-card-open" :to="{name:'essay',params:{id:row.id}}">{{ row.title }}</RouterLink></h2>
      <time class="muted tabular-nums" :datetime="row.record_date">{{ displayDate(row.record_date,row.calendar_date) }}</time>
    </header>
    <p class="essay-prose" :class="{'record-card-excerpt':!detail}">{{ row.content }}</p>
    <ul v-if="row.tags?.length" class="flex flex-wrap gap-1" aria-label="标签">
      <li v-for="tag in row.tags" :key="tag" class="tag">{{ tag }}</li>
    </ul>
    <PhotoGrid v-if="!trash&&images.length" class="record-card-interactive" :images="images" :max="detail?9:3" @image-error="refreshExpiredPhoto" />
    <footer class="flex gap-2 flex-wrap record-card-interactive">
      <button v-if="trash" class="btn btn-quiet min-h-11" :disabled="busy" @click="$emit('restore',row)">恢复随笔</button>
      <template v-else>
        <button class="btn btn-quiet min-h-11" :disabled="busy" @click="$emit('edit',row)">编辑</button>
        <button v-if="detail" class="btn btn-quiet min-h-11" :disabled="busy" @click="$emit('archive',row)">{{ row.is_archived?'取消归档':'归档' }}</button>
        <button v-if="detail" class="btn btn-quiet min-h-11" :disabled="busy" @click="$emit('delete',row)">移入回收站</button>
      </template>
    </footer>
  </article>
</template>

<style scoped>
.essay-card { position:relative; display:grid; min-width:0; gap:.7rem; padding:var(--record-card-padding); overflow:hidden; }
.essay-title { font:700 1.2rem/1.45 var(--serif); overflow-wrap:anywhere; }
.essay-prose { white-space:pre-wrap; overflow-wrap:anywhere; line-height:1.85; }
</style>
