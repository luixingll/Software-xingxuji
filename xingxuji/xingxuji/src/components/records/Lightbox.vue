<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, ImageOff, X, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { useOriginalPhoto } from './useOriginalPhoto.js'

const props = defineProps({
  images: { type: Array, required: true },
  index: { type: Number, required: true },
})
const emit = defineEmits(['update:index', 'close', 'image-error'])
const dialog = ref(null)
const viewport = ref(null)
const zoom = ref(1)
const failed = ref(false)
const current = computed(() => props.images[props.index])
const image = ref(null)
const { source,status,message,retry,confirm } = useOriginalPhoto(()=>current.value)

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => {
  image.value?.removeAttribute('src')
  if (dialog.value?.open) dialog.value.close()
})

function move(offset) {
  const count = props.images.length
  if (count > 1) emit('update:index', (props.index + offset + count) % count)
}

watch([() => props.index, source], () => {
  zoom.value = 1
  failed.value = false
  viewport.value?.scrollTo(0, 0)
})

function onKeydown(event) {
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    move(event.key === 'ArrowLeft' ? -1 : 1)
  }
}

async function changeZoom(next, pointer) {
  const area = viewport.value
  const previous = zoom.value
  const value = Math.min(4, Math.max(1, next))
  if (!area || value === previous) return
  const { left, top } = area.getBoundingClientRect()
  const x = pointer ? pointer.clientX - left : area.clientWidth / 2
  const y = pointer ? pointer.clientY - top : area.clientHeight / 2
  const ratio = value / previous
  const newLeft = (area.scrollLeft + x) * ratio - x
  const newTop = (area.scrollTop + y) * ratio - y
  zoom.value = value
  await nextTick()
  area.scrollTo(newLeft, newTop)
}

function wheelZoom(event) {
  if (!event.deltaY) return
  const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15
  void changeZoom(zoom.value * factor, event)
}

function failImage() {
  if (current.value?.loadOriginal) status.value = 'error'
  else failed.value = true
  if (current.value) emit('image-error', current.value)
}
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="photo-lightbox" aria-label="照片预览" @click.self="emit('close')"
      @cancel.prevent="emit('close')" @keydown="onKeydown">
      <div class="lightbox-layout">
        <header class="lightbox-header">
          <p class="lightbox-count" aria-live="polite">{{ index + 1 }} / {{ images.length }}</p>
          <button type="button" class="lightbox-button close-photo" aria-label="关闭照片预览" autofocus @click="emit('close')">
            <X :size="20" aria-hidden="true" />
          </button>
        </header>

        <div ref="viewport" class="lightbox-viewport" @wheel.prevent="wheelZoom">
          <div v-if="source && !failed && !status" class="lightbox-canvas" :style="{ '--photo-zoom': zoom }">
            <img :key="source" ref="image" :src="source" :alt="current.caption || `照片 ${index + 1}`"
              :referrerpolicy="current.imageKit ? 'origin' : 'no-referrer'" decoding="async" draggable="false" @error="failImage" />
          </div>
          <p v-else class="lightbox-missing"><ImageOff aria-hidden="true" /> {{ message || '照片暂时无法显示' }}</p>
        </div>

        <footer class="lightbox-footer">
          <p v-if="current?.caption" class="lightbox-caption">{{ current.caption }}</p>
          <div v-if="status==='manual'||status==='offline'||status==='error'" class="grid gap-2">
            <button v-if="status==='manual'" type="button" class="lightbox-button justify-self-start" @click="confirm">查看原图</button>
            <button v-else type="button" class="lightbox-button justify-self-start" @click="retry">重试</button>
          </div>
          <div class="lightbox-actions">
            <button type="button" class="lightbox-button" aria-label="上一张" :disabled="images.length < 2" @click="move(-1)">
              <ChevronLeft :size="20" aria-hidden="true" />
            </button>
            <div v-if="source && !failed && !status" class="lightbox-zoom" role="group" aria-label="图片缩放">
              <button type="button" class="lightbox-button" aria-label="缩小照片" :disabled="zoom <= 1" @click="changeZoom(zoom / 1.25)">
                <ZoomOut :size="17" aria-hidden="true" />
              </button>
              <button type="button" class="lightbox-button lightbox-scale" aria-label="重置照片缩放" @click="changeZoom(1)">
                {{ Math.round(zoom * 100) }}%
              </button>
              <button type="button" class="lightbox-button" aria-label="放大照片" :disabled="zoom >= 4" @click="changeZoom(zoom * 1.25)">
                <ZoomIn :size="17" aria-hidden="true" />
              </button>
            </div>
            <button type="button" class="lightbox-button next-photo" aria-label="下一张" :disabled="images.length < 2" @click="move(1)">
              <ChevronRight :size="20" aria-hidden="true" />
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.photo-lightbox {
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(calc(100% - 1.25rem), 68rem);
  max-width: none;
  max-height: calc(100dvh - 1.25rem);
  padding: 0;
  border: 1px solid #ffffff26;
  border-radius: 0.85rem;
  background: #201b26;
  color: #fff;
  overflow: auto;
}
.photo-lightbox::backdrop { background: #151119d9; }
.lightbox-layout { display: grid; min-width: 0; }
.lightbox-header {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  min-height: 2.9rem;
  padding-inline: 0.55rem;
}
.lightbox-count { grid-column: 2; margin: 0; font-variant-numeric: tabular-nums; }
.close-photo { justify-self: end; }
.lightbox-viewport {
  width: 100%;
  height: min(65dvh, 46rem);
  overflow: auto;
  overscroll-behavior: contain;
  background: #151119;
}
.lightbox-canvas {
  width: calc(100% * var(--photo-zoom));
  height: calc(100% * var(--photo-zoom));
}
.lightbox-canvas img { display: block; width: 100%; height: 100%; object-fit: contain; }
.lightbox-missing { display: grid; height: 100%; gap: 0.55rem; place-content: center; justify-items: center; color: #e4dce9; }
.lightbox-footer { padding: 0.4rem 0.55rem 0.55rem; }
.lightbox-caption {
  max-height: 16dvh;
  overflow: auto;
  margin: 0.15rem 0 0.38rem;
  padding: 0.2rem 0.5rem;
  text-align: center;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.lightbox-actions { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 0.25rem; }
.lightbox-zoom { display: flex; grid-column: 2; gap: 0.12rem; }
.next-photo { grid-column: 3; justify-self: end; }
.lightbox-button {
  display: inline-grid;
  place-items: center;
  justify-self: start;
  min-width: 2.4rem;
  min-height: 2.4rem;
  padding: 0.23rem 0.35rem;
  border: 1px solid transparent;
  border-radius: 0.45rem;
  color: #fff;
}
.lightbox-button:hover:not(:disabled) { background: #ffffff26; }
.lightbox-button:focus-visible { outline-color: white; }
.lightbox-button:disabled { opacity: 0.45; }
.lightbox-scale { min-width: 3rem; font-size: 0.78rem; font-variant-numeric: tabular-nums; }
.close-photo, .next-photo { justify-self: end; }
</style>
