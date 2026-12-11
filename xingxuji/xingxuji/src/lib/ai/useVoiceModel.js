import { onBeforeUnmount, onMounted, reactive, computed } from 'vue'
import { Capacitor, registerPlugin } from '@capacitor/core'

export const androidVoice = registerPlugin('OfflineVoice')
const state = reactive({ phase:'missing', bytes:0, total:0, error:'' })
let pending

export function useVoiceModel() {
  const available = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('OfflineVoice')
  const busy = computed(() => ['downloading','verifying','extracting'].includes(state.phase))
  let subscription, disposed
  const update = progress => Object.assign(state, progress)
  onMounted(async () => {
    if (!available) return
    try {
      subscription = await androidVoice.addListener('voiceModelProgress', update)
      if (disposed) return void subscription.remove()
      update(await androidVoice.modelStatus())
    } catch (cause) { state.error = cause.message }
  })
  onBeforeUnmount(() => {
    disposed = true
    void subscription?.remove()
  })

  async function download() {
    if (pending) return pending
    state.error = ''
    pending = androidVoice.downloadModel().then(update).catch(cause => {
      state.error = cause.message || '语音包下载失败，请联网后重试。'
    }).finally(() => { pending = null })
    return pending
  }

  async function remove() {
    state.error = ''
    try { update(await androidVoice.deleteModel()) }
    catch (cause) { state.error = cause.message }
  }

  return { available, state, busy, download, remove }
}
