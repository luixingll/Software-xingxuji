<script setup>
import PagedFeed from '../PagedFeed.vue'
import { localDate } from '../../lib/dates.js'
import WishPhotos from './WishPhotos.vue'

defineProps({ rows: { type: Array, required: true }, total: Number, loadPage: Function, busy: Boolean })
const emit = defineEmits(['edit','remove'])
</script>

<template>
  <section aria-labelledby="wish-timeline-title">
    <h3 id="wish-timeline-title">感受与照片</h3>
    <p v-if="!rows.length" class="muted">还没有感受记录。</p>
    <PagedFeed v-else tag="ol" row-tag="li" list-class="wish-timeline"
      row-class="wish-timeline-entry overflow-hidden min-w-0" :first="rows" :total="total" :load-page="loadPage">
      <template #default="{ row: log }">
        <div class="wish-timeline-heading">
          <div class="flex flex-wrap gap-2 items-center">
            <time class="tabular-nums muted" :datetime="log.created_at">{{ localDate(new Date(log.created_at)) }}</time>
            <span v-if="log.kind === 'fulfilled'" class="wish-stamp">实现时记下</span>
          </div>
          <div class="flex flex-wrap gap-1">
            <button type="button" class="btn btn-quiet wish-touch" :disabled="busy" @click="emit('edit', log)">编辑记录</button>
            <button type="button" class="btn btn-quiet wish-touch" :disabled="busy" @click="emit('remove', log)">删除记录</button>
          </div>
        </div>
        <p v-if="log.content" class="wish-prose">{{ log.content }}</p>
        <WishPhotos v-if="log.image_urls.length" :photos="log.image_urls" full />
      </template>
    </PagedFeed>
  </section>
</template>

<style scoped>
h3 { font: 700 1.15rem var(--serif); margin: .8rem 0 .65rem; }
:deep(.wish-timeline) { list-style: none; margin: 0; padding: 0 0 0 .8rem; border-left: 1px solid var(--line); display: grid; gap: .7rem; }
:deep(.wish-timeline-entry) { display: grid; gap: .4rem; border-radius: .6rem; padding: .6rem; background: var(--surface-alt); }
.wish-timeline-heading { display: flex; flex-wrap: wrap; gap: .35rem; align-items: center; justify-content: space-between; }
</style>
