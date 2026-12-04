<script setup>
import { ref } from 'vue'
import { Ellipsis } from 'lucide-vue-next'
import { useRecordPhotos } from './useRecordPhotos.js'
import { displayDate } from '../../utils/chinadate.js'
import PhotoGrid from './PhotoGrid.vue'
const props=defineProps({row:{type:Object,required:true},detail:Boolean,trash:Boolean,busy:Boolean})
const emit=defineEmits(['edit','archive','delete','restore'])
const menu=ref(null)
const {photoView,images,refreshExpiredPhoto}=useRecordPhotos(()=>props.row,true,()=>props.detail)

function closeMenu() {
  menu.value.open=false
  menu.value.querySelector('summary')?.focus()
}

function operate(action) {
  closeMenu()
  emit(action,props.row)
}
</script>

<template>
  <article ref="photoView" class="panel essay-card">
    <header class="essay-heading">
      <h2 v-if="detail || trash" class="essay-title" :class="{ 'line-clamp-1':!detail }">{{ row.title }}</h2>
      <h2 v-else class="essay-title min-w-0"><RouterLink class="essay-title-link record-card-open line-clamp-1" :to="{name:'essay',params:{id:row.id}}">{{ row.title }}</RouterLink></h2>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <time class="essay-date text-xs tabular-nums" :datetime="row.record_date">{{ displayDate(row.record_date,row.calendar_date) }}</time>
        <details v-if="!detail && !trash" ref="menu" class="essay-menu record-card-interactive" data-back-menu @keydown.esc.stop="closeMenu">
          <summary class="btn btn-quiet min-h-11 min-w-11" :aria-label="`更多操作 · ${row.title}`"><Ellipsis :size="20" aria-hidden="true" /></summary>
          <div class="panel essay-menu-actions">
            <button type="button" class="btn btn-quiet min-h-11" :disabled="busy" @click="operate('edit')">编辑</button>
            <button type="button" class="btn btn-quiet min-h-11" :disabled="busy" @click="operate('archive')">{{ row.is_archived?'取消归档':'归档' }}</button>
            <button type="button" class="btn btn-quiet min-h-11" :disabled="busy" @click="operate('delete')">删除</button>
          </div>
        </details>
      </div>
    </header>
    <p class="essay-prose text-sm leading-relaxed" :class="{ 'line-clamp-3':!detail }">{{ row.content }}</p>
    <ul v-if="row.tags?.length" class="flex flex-wrap gap-1" aria-label="标签">
      <li v-for="tag in row.tags" :key="tag" class="tag">{{ tag }}</li>
    </ul>
    <PhotoGrid v-if="!trash&&images.length" class="record-card-interactive" :images="images" :preview="!detail" :max="Infinity" @image-error="refreshExpiredPhoto" />
    <footer v-if="trash || detail" class="flex gap-2 flex-wrap record-card-interactive">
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
.essay-card { position:relative; display:grid; min-width:0; gap:.85rem; padding:var(--record-card-padding); overflow:hidden; }
.essay-heading { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:.75rem; align-items:center; }
.essay-card:has(.essay-menu[open]) { z-index:2; }
.essay-card:has(.essay-menu[open]) { overflow:visible; }
.essay-menu summary { list-style:none; cursor:pointer; }
.essay-menu summary::-webkit-details-marker { display:none; }
.essay-menu-actions { position:absolute; inset-inline-end:0; top:100%; width:max-content; padding:.4rem; display:grid; gap:.25rem; }
.essay-title { color:var(--text-primary,var(--text)); font-size:1rem; font-weight:500; overflow-wrap:anywhere; }
.essay-title-link { color:inherit; }
.essay-date { color:var(--text-tertiary,var(--muted)); }
.essay-prose { color:var(--text-secondary,var(--muted)); font-weight:400; font-style:normal; white-space:pre-wrap; overflow-wrap:anywhere; }
</style>
