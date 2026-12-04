import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { photoSignedLifetime, recordPhotoImages, releasePhotoImages, resolvePhotoImages, subscribeEntries } from '../../repository/index.ts'
import { imageKitPhotoId } from '../../lib/imageKitIdentity.js'

export function useRecordPhotos(entry, lazy = false, detail = () => false) {
  const sourcePhotos = computed(() => recordPhotoImages(entry()))
  const images = shallowRef([])
  const retrySigning = ref(0)
  const photoView = ref()
  const visible = ref(!lazy)
  let signingStartedAt = 0
  let unsubscribe
  const refreshImageKit = () => {
    if (visible.value && sourcePhotos.value.some(photo=>imageKitPhotoId(photo.path))) retrySigning.value++
  }

  function replacePhotos(next) {
    releasePhotoImages(images.value)
    images.value = next
  }

  function refreshExpiredPhoto(image) {
    const now = Date.now()
    if (!image.path || !/^https?:/.test(image.url) || now - signingStartedAt < (photoSignedLifetime - 30) * 1000) return
    signingStartedAt = now
    retrySigning.value++
  }

  watch(photoView, (element, _, onCleanup) => {
    if (!lazy || !element) return
    if (typeof IntersectionObserver === 'undefined') { visible.value = true; return }
    const observer = new IntersectionObserver(([item]) => { visible.value = item.isIntersecting })
    observer.observe(element)
    onCleanup(() => observer.disconnect())
  }, { flush: 'post' })
  watch([() => entry()?.kind, () => JSON.stringify(sourcePhotos.value), retrySigning, visible,detail], async ([kind, signature,,,full], previous, onCleanup) => {
    const source = sourcePhotos.value
    if (kind !== previous[0] || signature !== previous[1]) {
      replacePhotos(source.map(photo => ({ ...photo, url: photo.path ? '' : photo.url })))
    }
    if (!source.length || !visible.value) {
      replacePhotos(source.map(photo => ({ ...photo, url: photo.path ? '' : photo.url })))
      return
    }
    signingStartedAt = Date.now()

    let current = true
    onCleanup(() => { current = false })
    try {
      const resolved = await resolvePhotoImages(kind, source,{ thumbnails:!full })
      if (current) replacePhotos(resolved)
      else releasePhotoImages(resolved)
    } catch {
      // Keep legacy links and show placeholders for unavailable managed photos.
    }
  }, { immediate: true })
  onMounted(() => {
    window.addEventListener('xingxuji:imagekit-change',refreshImageKit)
    unsubscribe = subscribeEntries(() => {
      if (visible.value && images.value.some(photo => photo.path && !photo.url)) retrySigning.value++
    },{poll:false})
  })
  onBeforeUnmount(() => {
    window.removeEventListener('xingxuji:imagekit-change',refreshImageKit)
    unsubscribe?.()
    releasePhotoImages(images.value)
  })
  return { photoView, images, refreshExpiredPhoto }
}
