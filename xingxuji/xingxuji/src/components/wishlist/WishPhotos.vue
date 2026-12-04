<script setup>
import PhotoGrid from '../records/PhotoGrid.vue'
import RecordArtwork from '../records/RecordArtwork.vue'
import { Sparkles } from 'lucide-vue-next'
import { useRecordPhotos } from '../records/useRecordPhotos.js'

const props = defineProps({ photos: { type: Array, required: true }, cover: Boolean, full: Boolean, preview: Boolean })
const { images, photoView, refreshExpiredPhoto } = useRecordPhotos(() => ({
  kind: props.cover ? 'wish-cover' : 'wish-log', images: props.photos,
}),true,()=>props.full)
</script>

<template>
  <div ref="photoView" class="wish-photos min-w-0">
    <RecordArtwork v-if="cover" :photo="images[0]" label="愿望封面" :icon="Sparkles" tall :detail="full" @image-error="refreshExpiredPhoto" />
    <PhotoGrid v-else-if="images.length" :images="images" :preview="preview" :max="full ? Infinity : 3"
      @image-error="refreshExpiredPhoto" />
  </div>
</template>
