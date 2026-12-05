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
const desktop = ref(false)
const mobileCols = computed(() => Math.max(1, Math.trunc(props.colsMobile) || 2))
const desktopCols = computed(() => Math.max(1, Math.trunc(props.colsDesktop) || 3))
const maxPhotos = computed(() => Math.max(1, Math.trunc(props.max) || 3))
const shown = computed(() => photos.value.slice(0, props.preview
  ? desktop.value ? Math.min(desktopCols.value,maxPhotos.value) : mobileCols.value
  : maxPhotos.value))
const hiddenCount = computed(() => photos.value.length - shown.value.length)
const columns = computed(() => ({
  '--photo-cols-mobile': mobileCols.value,
  '--photo-cols-desktop': desktopCols.value,
}))

let breakpoint
const updateBreakpoint = () => { desktop.value = Boolean(breakpoint?.matches) }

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
  breakpoint = window.matchMedia?.('(min-width: 48rem)')
  breakpoint?.addEventListener?.('change',updateBreakpoint)
  updateBreakpoint()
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
onBeforeUnmount(() => { clearHold(); observer?.disconnect(); breakpoint?.removeEventListener?.('change',updateBreakpoint) })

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
    :class="{ 'photo-preview preview-thumbnails': preview }" :style="columns" role="group" :aria-label="preview ? `${photos.length} 张照片` : '照片'">
    <div v-for="(image, index) in shown" :key="`${image.path || image.url}-${index}`" ref="tiles" :data-photo-index="index"
      class="photo-tile aspect-[4/3] rounded-lg overflow-hidden relative min-w-0">
      <OriginalPhoto v-if="!preview" :photo="image" :active="!viewportOnly || visibleTiles.has(String(index))" :label="image.caption || `照片 ${index + 1}`" @show="openPhoto(index,$event)" />
      <button v-else type="button" class="photo-button relative block h-full w-full" :class="{ 'photo-hold': openOnHold }"
        :aria-label="hiddenCount && index === shown.length - 1
          ? `查看第 ${index + 1} 张及其余 ${hiddenCount} 张照片` : `查看第 ${index + 1} 张照片`"
        :aria-description="image.caption || undefined" @click="openPhoto(index, $event.currentTarget)"
        @pointerdown="startHold(index, $event)" @pointermove="moveHold" @pointerup="clearHold" @pointerleave="clearHold"
        @pointercancel="clearHold" @contextmenu="openContext(index, $event)">
        <img v-if="image.url && !failed.has(image.url) && (!viewportOnly || visibleTiles.has(String(index)))" :src="image.url" :alt="image.caption || `照片 ${index + 1}`"
          class="w-full h-full object-cover block" loading="lazy" decoding="async"
          :referrerpolicy="image.imageKit ? 'origin' : 'no-referrer'"
          @error="failPhoto(image)" />
        <span v-else class="photo-unavailable grid h-full w-full place-items-center" aria-hidden="true"><ImageOff /></span>
        <span v-if="hiddenCount && index === shown.length - 1" class="photo-more" aria-hidden="true">+{{ hiddenCount }}</span>
      </button>
    </div>
    <Lightbox v-if="selected !== null" v-model:index="selected" :images="photos"
      @close="closePhoto" @image-error="failPhoto" />
  </div>
</template>

<style scoped>
.photo-grid { grid-template-columns: repeat(var(--photo-cols-mobile), minmax(0, 1fr)); }
.photo-grid.photo-preview { grid-template-columns:repeat(var(--photo-cols-mobile),44px); }
.photo-tile { background: var(--bg-elevated, var(--surface-alt)); }
.photo-button:focus-visible { outline: 0.16rem solid var(--accent); outline-offset: -0.16rem; }
.photo-hold { -webkit-touch-callout: none; touch-action: manipulation; }
.photo-unavailable { color: var(--muted); }
.photo-more {
  position: absolute;
  right: 0.35rem;
  bottom: 0.35rem;
  border-radius: 0.35rem;
  padding: 0.12rem 0.42rem;
  background: rgb(0 0 0 / 72%);
  color: white;
  font-weight: 650;
  font-size: 0.9rem;
}
@media (min-width: 48rem) {
  .photo-grid { grid-template-columns: repeat(var(--photo-cols-desktop), minmax(0, 1fr)); }
  .photo-grid.photo-preview { grid-template-columns:repeat(var(--photo-cols-desktop),44px); }
}
</style>
