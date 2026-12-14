<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { ImageOff } from 'lucide-vue-next'
import Lightbox from './Lightbox.vue'
import OriginalPhoto from './OriginalPhoto.vue'
import { safeImageUrl } from './recordKinds.js'
import { appStore } from '../../stores/appStore.js'

const props = defineProps({
  images: { type: Array, default: () => [] },
  max: { type: Number, default: 3 },
  colsMobile: { type: Number, default: 3 },
  colsDesktop: { type: Number, default: 3 },
  openOnHold: Boolean,
  preview: Boolean,
})
const emit = defineEmits(['image-error'])

function displayUrl(value) {
  if (typeof value !== 'string') return ''
  return value.startsWith('blob:') ? value : appStore.platform.web ? safeImageUrl(value) : ''
}
const localUrl = /^(?:blob:|asset:\/\/|https?:\/\/asset\.localhost\/|(?:capacitor|https?):\/\/localhost\/_capacitor_file_\/)/

const photos = computed(() => props.images.flatMap((image) => {
  const photo = typeof image === 'string' ? { url: image } : image
  if (!photo) return []
  const url = photo.managed && localUrl.test(photo.url) ? photo.url : displayUrl(photo.url)
  if (!url && !photo.path) return []
  return [{ url, path: photo.path, loadOriginal: typeof photo.loadOriginal === 'function' ? photo.loadOriginal : undefined,
    imageKit:Boolean(photo.imageKit), caption: typeof photo.caption === 'string' ? photo.caption : '' }]
}))
const mobileCols = computed(() => Math.max(1, Math.trunc(props.colsMobile) || 2))
const desktopCols = computed(() => Math.max(1, Math.trunc(props.colsDesktop) || 3))
const maxPhotos = computed(() => Math.max(1, Math.trunc(props.max) || 3))
const shown = computed(() => photos.value.slice(0, props.preview ? 3 : maxPhotos.value))
const columns = computed(() => ({
  '--photo-cols-mobile': mobileCols.value,
  '--photo-cols-desktop': desktopCols.value,
}))

const failed = ref(new Set())
const tiles = ref([])
const visibleTiles = ref(new Set())
const viewportOnly = typeof IntersectionObserver !== 'undefined'
let observer
const selected = ref(null)
let opener = null
let holdTimer
let point

function openPhoto(index, target) {
  if (selected.value !== null) return
  opener = target
  selected.value = index
}

function clearHold() {
  clearTimeout(holdTimer)
  point = null
}

function startHold(index, event) {
  if (!props.openOnHold || event.pointerType === 'mouse') return
  clearHold()
  point = { x: event.clientX, y: event.clientY }
  const target = event.currentTarget
  holdTimer = setTimeout(() => openPhoto(index, target), 500)
}

function moveHold(event) {
  if (point && Math.hypot(event.clientX - point.x, event.clientY - point.y) > 12) clearHold()
}

function openContext(index, event) {
  if (!props.openOnHold) return
  event.preventDefault()
  openPhoto(index, event.currentTarget)
}
onMounted(() => {
  if (!viewportOnly) return
  observer = new IntersectionObserver(entries => {
    const visible = new Set(visibleTiles.value)
    for (const { target,isIntersecting } of entries) {
      if (isIntersecting) visible.add(target.dataset.photoIndex)
      else visible.delete(target.dataset.photoIndex)
    }
    visibleTiles.value = visible
  })
  for (const element of tiles.value) observer.observe(element)
})
watchEffect(() => {
  const elements = [...tiles.value]
  if (!observer) return
  observer.disconnect()
  for (const element of elements) observer.observe(element)
},{ flush:'post' })
onBeforeUnmount(() => { clearHold(); observer?.disconnect() })

async function closePhoto() {
  selected.value = null
  const trigger = opener
  opener = null
  await nextTick()
  if (trigger?.isConnected) trigger.focus({ preventScroll: true })
}

function failPhoto(photo) {
  failed.value.add(photo.url)
  emit('image-error', photo)
}

watch(photos, (next) => {
  const urls = new Set(next.map(({ url }) => url))
  failed.value = new Set([...failed.value].filter((url) => urls.has(url)))
  if (selected.value === null) return
  if (!next.length) void closePhoto()
  else if (selected.value >= next.length) selected.value = next.length - 1
})
</script>

<template>
  <div v-if="photos.length" class="photo-grid grid gap-2 w-full min-w-0 relative overflow-hidden"
    :class="{ 'list-photo-row': preview }" :style="columns" role="group" :aria-label="preview ? `${photos.length} 张照片` : '照片'">
    <div v-for="(image, index) in shown" :key="`${image.path || image.url}-${index}`" ref="tiles" :data-photo-index="index"
      class="photo-tile aspect-[4/3] rounded-lg overflow-hidden relative min-w-0">
      <OriginalPhoto v-if="!preview" :photo="image" :active="!viewportOnly || visibleTiles.has(String(index))" :label="image.caption || `照片 ${index + 1}`" @show="openPhoto(index,$event)" />
      <button v-else type="button" class="photo-button relative block h-full w-full" :class="{ 'photo-hold': openOnHold }"
        :aria-label="'查看第 ' + (index + 1) + ' 张照片'"
        :aria-description="image.caption || undefined" @click="openPhoto(index, $event.currentTarget)"
        @pointerdown="startHold(index, $event)" @pointermove="moveHold" @pointerup="clearHold" @pointerleave="clearHold"
        @pointercancel="clearHold" @contextmenu="openContext(index, $event)">
        <img v-if="image.url && !failed.has(image.url) && (!viewportOnly || visibleTiles.has(String(index)))" :src="image.url" :alt="image.caption || `照片 ${index + 1}`"
          class="w-full h-full object-cover block" loading="lazy" decoding="async"
          :referrerpolicy="image.imageKit ? 'origin' : 'no-referrer'"
          @error="failPhoto(image)" />
        <span v-else class="photo-unavailable grid h-full w-full place-items-center" aria-hidden="true"><ImageOff /></span>
      </button>
    </div>
    <span v-if="preview && photos.length>3" class="photo-count">共{{ photos.length }}张</span>
    <Lightbox v-if="selected !== null" v-model:index="selected" :images="photos"
      @close="closePhoto" @image-error="failPhoto" />
  </div>
</template>

<style scoped>
.photo-grid { grid-template-columns: repeat(var(--photo-cols-mobile), minmax(0, 1fr)); }
.photo-tile { background: var(--bg-elevated, var(--surface-alt)); }
.photo-button:focus-visible { outline: 0.16rem solid var(--accent); outline-offset: -0.16rem; }
.photo-hold { -webkit-touch-callout: none; touch-action: manipulation; }
.photo-unavailable { color: var(--muted); }
.photo-grid.list-photo-row {
  display:flex;
  flex-wrap:nowrap;
  align-items:center;
  gap:6px;
}
.list-photo-row .photo-tile {
  flex:0 1 44px;
  width:44px;
  aspect-ratio:1;
}
.photo-count {
  flex:none;
  margin-inline-start:auto;
  white-space:nowrap;
  color:var(--muted);
  font-size:12px;
  font-variant-numeric:tabular-nums;
}
@media (min-width: 48rem) {
  .photo-grid { grid-template-columns: repeat(var(--photo-cols-desktop), minmax(0, 1fr)); }
}
</style>
