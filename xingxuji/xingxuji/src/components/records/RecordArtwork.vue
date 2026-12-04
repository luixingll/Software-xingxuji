<script setup>
import { computed, ref, watch } from 'vue'
import { ImageOff } from 'lucide-vue-next'
import { appStore } from '../../stores/appStore.js'
import { safeImageUrl } from './recordKinds.js'
import Lightbox from './Lightbox.vue'
import OriginalPhoto from './OriginalPhoto.vue'

const props = defineProps({
  photo:Object,
  label:{ type:String, required:true },
  icon:[Object,Function],
  tall:Boolean,
  detail:Boolean,
})
const emit = defineEmits(['image-error'])
const failed = ref(false)
const open = ref(false)
const source = computed(() => {
  const photo = props.photo
  if (!photo?.url) return ''
  if (photo.managed || photo.url.startsWith('blob:')) return photo.url
  return appStore.platform.web ? safeImageUrl(photo.url) : ''
})
const images = computed(() => [{ ...props.photo, url:source.value }])
watch(source,() => { failed.value = false; if (!source.value) open.value = false })
</script>

<template>
  <div class="record-artwork" :class="{ 'record-artwork-tall': tall }">
    <OriginalPhoto v-if="detail && photo && (photo.loadOriginal || source)" :photo="images[0]" :label="label" @show="open = true" />
    <component v-else :is="icon || ImageOff" :size="25" aria-hidden="true" />
    <button v-if="!detail && source && !failed" class="artwork-open" type="button" :aria-label="`查看${label}`" @click.stop="open = true">
      <img :src="source" :alt="label" loading="lazy" decoding="async"
        :referrerpolicy="photo?.imageKit ? 'origin' : 'no-referrer'"
        @error="failed = true; emit('image-error',photo)" />
    </button>
    <Lightbox v-if="open" :images="images" :index="0" @close="open = false" />
  </div>
</template>

<style scoped>
.record-artwork {
  position: relative;
  display: grid;
  place-items: center;
  flex: none;
  width: var(--record-artwork-width, clamp(3.65rem, 16%, 7rem));
  aspect-ratio: 3 / 4;
  border-radius: .6rem;
  overflow: hidden;
  color: var(--record-icon-color, var(--muted));
  background: var(--surface-alt);
}
.record-artwork-tall { aspect-ratio: 2 / 3; }
.artwork-open, .artwork-open img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; }
.record-artwork button:focus-visible { z-index:1; outline: 2px solid var(--accent); outline-offset:-2px; }
</style>
