<script setup>
import PhotoGrid from '../records/PhotoGrid.vue'
import { useRecordPhotos } from '../records/useRecordPhotos.js'

const props = defineProps({ photos: { type: Array, required: true }, cover: Boolean, full: Boolean })
const { images, refreshExpiredPhoto } = useRecordPhotos(() => ({
  kind: props.cover ? 'wish-cover' : 'wish-log', images: props.photos,
}))
</script>

<template>
  <PhotoGrid v-if="images.length" :images="images" :max="full ? Infinity : 3"
    :cols-mobile="cover ? 1 : 2" :cols-desktop="cover ? 1 : 3" class="wish-photos"
    :class="{ 'wish-cover-grid': cover }" @image-error="refreshExpiredPhoto" />
</template>

<style scoped>
.wish-cover-grid { max-width: 23rem; }
</style>
