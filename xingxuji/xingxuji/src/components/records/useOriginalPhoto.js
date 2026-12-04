import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { appStore } from '../../stores/appStore.js'
import { imageKitDataSaver } from '../../lib/imageKitPhotos.js'

export function useOriginalPhoto(photo, enabled = () => true) {
  const original = ref('')
  const status = ref('')
  const attempt = ref(0)
  const confirmed = ref(false)
  const browser = !appStore.platform.native && !appStore.platform.desktop && !appStore.direct
  const source = computed(()=>photo()?.loadOriginal ? original.value : photo()?.url ?? '')
  watch(photo,()=>{ confirmed.value=false },{ flush:'sync' })
  watch([photo,enabled,attempt,imageKitDataSaver],async ([current,active],_,onCleanup)=>{
    const controller = new AbortController()
    let url = ''
    onCleanup(()=>{ controller.abort(); if (url.startsWith('blob:')) URL.revokeObjectURL(url) })
    original.value=''
    status.value=''
    if (!active || !current?.loadOriginal) return
    status.value='loading'
    const manual = browser && !confirmed.value && (imageKitDataSaver.value || navigator.connection?.saveData)
    try {
      url = await current.loadOriginal(controller.signal,{ cacheOnly:true })
      if (!url && !controller.signal.aborted && navigator.onLine !== false && !manual) {
        url = await current.loadOriginal(controller.signal,{ limit:browser && !confirmed.value ? 5_000_000 : Infinity })
      }
      if (controller.signal.aborted && url.startsWith('blob:')) URL.revokeObjectURL(url)
      if (!controller.signal.aborted) {
        original.value=url
        status.value=url ? '' : navigator.onLine === false ? 'offline' : manual ? 'manual' : 'error'
      }
    } catch(error) {
      if (!controller.signal.aborted) status.value = error?.code==='MEDIA_MANUAL' ? 'manual' : 'error'
    }
  },{ immediate:true })
  const retry = () => { attempt.value++ }
  const confirm = () => { confirmed.value=true; retry() }
  const reconnect = () => { if (status.value === 'offline' || status.value === 'error') retry() }
  onMounted(()=>window.addEventListener('online',reconnect))
  onUnmounted(()=>window.removeEventListener('online',reconnect))
  const message = computed(()=>({ loading:'正在加载原图…',offline:'暂无本地副本，联网后自动加载',
    error:'原图加载失败，请稍后重试',manual:'高清原图需要确认后加载' })[status.value] ?? '')
  return { source,status,message,retry,confirm }
}
