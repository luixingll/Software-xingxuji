<script setup>
import { onBeforeUnmount,onMounted,ref,watch } from 'vue'
import { lastRecordSave, recordSaveStatus, saveScope } from '../lib/recordSaveStatus.js'
const message = ref('')
let serial = 0
let timer
function close() { lastRecordSave.value = null }
async function refresh() {
  const version = ++serial
  clearTimeout(timer)
  const receipt = lastRecordSave.value
  if (!receipt || receipt.scope !== saveScope()) { message.value = ''; return }
  try {
    const status = await recordSaveStatus(receipt)
    if (version !== serial || receipt.scope !== saveScope()) return
    message.value = status
    if (!/待|失败/.test(status)) timer = setTimeout(close,6500)
  } catch {
    if (version === serial) message.value = '记录已保存，暂时无法核对同步状态'
  }
}
const events = ['xingxuji:archive','xingxuji:imagekit-change','xingxuji:notification-binding']
watch(lastRecordSave, () => { message.value=''; void refresh() }, { immediate:true })
watch(saveScope, close, { flush:'sync' })
onMounted(() => events.forEach(event=>window.addEventListener(event,refresh)))
onBeforeUnmount(() => {
  serial++
  clearTimeout(timer)
  events.forEach(event=>window.removeEventListener(event,refresh))
  close()
})
</script>
<template>
  <div v-if="message" class="panel save-notice">
    <span role="status">{{ message }}</span>
    <button type="button" class="btn btn-quiet" aria-label="关闭保存提示" @click="close">关闭</button>
  </div>
</template>
<style scoped>
.save-notice { position:fixed; z-index:7; left:50%; bottom:calc(12px + var(--sx-safe-bottom) + var(--bottom-action-inset, 0px)); transform:translateX(-50%);
  width:max-content; max-width:calc(100% - 24px); display:flex; align-items:center; gap:.7rem; padding:.4rem .75rem; }
.save-notice button { flex:none; min-height:44px; }
</style>
