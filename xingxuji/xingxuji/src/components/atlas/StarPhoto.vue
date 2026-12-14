<script setup>
import { computed } from 'vue'
import { useRecordPhotos } from '../records/useRecordPhotos.js'
const props = defineProps({ star: Object, single: Boolean })
const record = computed(() => ({
  ...props.star,
  images: props.single ? props.star.images.slice(0, 1) : props.star.images,
  kind: props.star.kind === 'log' ? 'wish-log' : props.star.kind === 'wish' ? 'wish-cover' : props.star.kind,
}))
const { photoView, images, refreshExpiredPhoto } = useRecordPhotos(() => record.value, true)
</script>
<template>
  <span ref="photoView" class="star-photos">
    <template v-for="(photo, i) in images" :key="i">
      <img
        v-if="photo.url"
        :src="photo.url"
        alt=""
        loading="lazy"
        decoding="async"
        @error="refreshExpiredPhoto(photo)"
      />
    </template>
  </span>
</template>
<style scoped>
.star-photos {
  display: flex;
  gap: 5px;
  flex: none;
}
.star-photos img {
  width: 42px;
  height: 52px;
  object-fit: cover;
  border-radius: 7px;
}
</style>
