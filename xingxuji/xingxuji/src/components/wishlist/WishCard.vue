<script setup>
import CategoryLabel from '../records/CategoryLabel.vue'
import { formatDate } from '../../utils/chinadate.js'
import { computed } from 'vue'
import { Stamp } from 'lucide-vue-next'
import { coverImages, wishTime } from '../../lib/wishlist.js'
import WishActions from './WishActions.vue'
import WishPhotos from './WishPhotos.vue'

const props = defineProps({ wish: { type: Object, required: true }, today: { type: String, required: true }, busy: Boolean })
const emit = defineEmits(['view','action'])
const cover = computed(() => coverImages(props.wish))
const photos = computed(() => props.wish.latestPhotos ?? [])
</script>

<template>
  <article class="panel wish-card overflow-hidden min-w-0">
    <div class="wish-card-heading">
      <WishPhotos :photos="cover" cover class="wish-card-interactive wish-card-cover" />
      <div class="min-w-0 grid gap-2">
        <header class="flex items-center justify-between gap-2 flex-wrap">
          <CategoryLabel module="wish" :record="wish" class="tag"/>
          <span v-if="wish.status === 'fulfilled'" class="wish-stamp"><Stamp :size="14" aria-hidden="true" /> 已实现</span>
        </header>
        <button type="button" class="wish-card-link wish-touch" :aria-label="`查看愿望 · ${wish.title}`" @click="emit('view', wish)">
          <h3>{{ wish.title }}</h3>
        </button>
        <p class="wish-card-time tabular-nums" :class="{ 'wish-time-someday': wish.status === 'pending' && wish.time_type === 'someday' }">
          {{ wishTime(wish, today) }}<span v-if="wish.status === 'pending' && wish.target_month"> · {{
            wish.target_calendar?.date_type === 'lunar' ? formatDate(wish.target_calendar, 'lunar') + ' · ' + wish.target_month : wish.target_month }}</span>
        </p>
      </div>
      <div class="wish-card-interactive"><WishActions :wish="wish" :busy="busy" @action="emit('action', $event, wish)" /></div>
    </div>
    <WishPhotos v-if="photos.length" class="wish-card-interactive" :photos="photos" preview />
    <p v-if="wish.latestContent" class="wish-card-summary muted">{{ wish.latestContent }}</p>
  </article>
</template>

<style scoped>
.wish-card { display:grid; position:relative; align-content:start; gap:8px; padding:12px; transition:opacity 160ms ease; }
.wish-card-heading { display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:start; gap:8px; }
.wish-card-cover { --record-artwork-width:48px; }
.wish-card-link { display: flex; align-items: center; justify-content: space-between; gap: .35rem; text-align: start; }
.wish-card-link::after { content: ''; position: absolute; inset: 0; }
.wish-card-interactive { position: relative; z-index: 1; min-width: 0; }
.wish-card-link h3 { margin:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; font:650 16px/1.4 var(--sans); }
.wish-card-link:hover { color: var(--accent); }
.wish-card-time { margin: 0; color: var(--muted); font-size: .85rem; }
.wish-time-someday { color: var(--wish-someday); }
.wish-card-summary { display: -webkit-box; overflow: hidden; overflow-wrap: anywhere; -webkit-line-clamp: 2; -webkit-box-orient: vertical; margin: .2rem 0; }
@media (prefers-reduced-motion: reduce) { .wish-card { transition: none; } }
</style>
