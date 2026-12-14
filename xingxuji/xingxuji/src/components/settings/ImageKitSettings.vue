<script setup>
import { computed,onMounted,onBeforeUnmount,ref,watch } from 'vue'
import { appStore } from '../../stores/appStore.js'
import { activeArchiveId } from '../../repository/local/activeArchive.ts'
import { cloudUser } from '../../lib/supabase.js'
import { flushImageKitQueue,imageKitWaitingWifi,changeImageKitMode,changeImageKitNetworkPreference,imageKitAuditIssues,imageKitDataSaver,imageKitProgress,imageKitQueueStatus,imageKitRequired,imageKitSettings,imageKitWifiOnly } from '../../lib/imageKitPhotos.js'
import { clearImageKitCache,imageKitCacheLimit,imageKitCacheStats } from '../../lib/imageKitStorage.js'
import { imageKitCleanupCount,pendingImageKitRemovals,restoreImageKitRemoval } from '../../lib/imageKitPhotoRecovery.js'

const pending = ref(0)
const stats = ref({ thumb:{count:0,bytes:0},original:{count:0,bytes:0} })
const bytes = computed(()=>stats.value.thumb.bytes+stats.value.original.bytes)
const mb = bytes => (bytes/1048576).toFixed(1)+' MB'
const busy = ref(false)
const message = ref('')
const error = ref('')
const removals = ref([])
const cleanupCount = ref(0)
let cleanupRevision = 0
let removalsRevision = 0
const kinds = {
  book:'阅读',movie:'观影',trip:'旅行',exercise:'运动',social:'情谊',essay:'随笔',
  diary:'日记',contact:'好友录','wish-cover':'愿望封面','wish-log':'愿望留痕',
}
const expiry = new Intl.DateTimeFormat('zh-CN',{ month:'short',day:'numeric',hour:'2-digit',minute:'2-digit' })

async function refresh() {
  const scope = activeArchiveId.value, owner = cloudUser.value?.id
  const next = await imageKitQueueStatus().catch(()=>pending.value)
  if(scope!==activeArchiveId.value || owner!==cloudUser.value?.id)return
  pending.value = next
  stats.value = await imageKitCacheStats().catch(()=>stats.value)
}

async function refreshRemovals() {
  const revision = ++removalsRevision
  const entries = await pendingImageKitRemovals().catch(()=>[])
  if (revision === removalsRevision) removals.value = entries
}

async function refreshCleanupCount() {
  const revision = ++cleanupRevision
  const count = await imageKitCleanupCount().catch(()=>null)
  if (revision === cleanupRevision && count !== null) cleanupCount.value = count
}

async function run(task) {
  if (busy.value) return
  busy.value = true
  message.value = ''
  error.value = ''
  try { await task() }
  catch (failure) { error.value = failure?.message || '图片存储暂时无法更新，请稍后重试。' }
  finally { await refresh(); busy.value = false }
}

async function retryPhotos(allowMobile=false) {
  await run(async()=>{
    if (navigator.onLine===false) throw new Error('当前离线，联网后会自动补传。')
    await flushImageKitQueue({reset:true,allowMobile})
    message.value = await imageKitQueueStatus() ? '仍有照片待补传，已保留在本机，稍后自动重试。' : '照片补传完成。'
  })
}

onMounted(() => {
  window.addEventListener('xingxuji:imagekit-status',refresh)
  window.addEventListener('xingxuji:imagekit-change',refresh)
  window.addEventListener('xingxuji:imagekit-removals',refreshRemovals)
  window.addEventListener('online',refreshCleanupCount)
  void refresh()
})
onBeforeUnmount(() => {
  window.removeEventListener('xingxuji:imagekit-status',refresh)
  window.removeEventListener('xingxuji:imagekit-change',refresh)
  window.removeEventListener('xingxuji:imagekit-removals',refreshRemovals)
  window.removeEventListener('online',refreshCleanupCount)
})
watch([() => cloudUser.value?.id,activeArchiveId], () => {
  pending.value = 0
  void refresh()
  removals.value = []
  cleanupCount.value = 0
  void refreshRemovals()
  void refreshCleanupCount()
}, { immediate:true })
</script>

<template>
  <section class="panel settings-panel grid" aria-labelledby="imagekit-settings-heading">
    <h2 id="imagekit-settings-heading">图片存储</h2>
    <label class="flex items-center gap-2 min-h-11">
      <input type="checkbox" :checked="Boolean(imageKitSettings)" :disabled="busy || !cloudUser || imageKitRequired"
        @change="$event.target.checked = Boolean(imageKitSettings); run(() => changeImageKitMode(!imageKitSettings))" />
      图片上传至图床
    </label>
    <p class="muted">{{ !cloudUser ? '登录后可上传至云端图床，当前图片仅保存本地' : imageKitRequired ? '云同步需要图片在云端，其他设备才能看到' : imageKitSettings ? '图片将在后台上传，业务记录仍保存在本机。' : '图片保存在本机。' }}</p>
    <label v-if="appStore.platform.native" class="flex items-center gap-2 min-h-11">
      <input type="checkbox" :checked="imageKitWifiOnly" @change="changeImageKitNetworkPreference('wifi',$event.target.checked)" /> 仅 Wi-Fi 补传
    </label>
    <label class="flex items-center gap-2 min-h-11">
      <input type="checkbox" :checked="imageKitDataSaver" @change="changeImageKitNetworkPreference('save-data',$event.target.checked)" /> 省流模式
    </label>
    <p v-if="cloudUser || pending" class="muted" aria-live="polite">{{ imageKitProgress ? `自动补传中 ${imageKitProgress.done} / ${imageKitProgress.total}` : pending ? `待补传 ${pending} 张（符合上传条件后自动重试）` : imageKitAuditIssues ? `${imageKitAuditIssues} 张图片引用待核对` : '全部图片已上传' }}</p>
    <template v-if="pending && imageKitSettings && !imageKitProgress">
      <p v-if="imageKitWaitingWifi && imageKitWifiOnly" class="muted">正在等待 Wi-Fi。可单次允许使用移动数据，保留原有设置。</p>
      <button type="button" class="btn btn-quiet justify-self-start" :disabled="busy"
        @click="retryPhotos(Boolean(imageKitWaitingWifi && imageKitWifiOnly))">{{ imageKitWaitingWifi && imageKitWifiOnly ? '本次使用移动数据补传' : '立即补传' }}</button>
    </template>
    <p v-if="cleanupCount" class="muted" aria-live="polite">{{ cleanupCount }} 个云端文件待清理</p>
    <details v-if="removals.length" class="grid">
      <summary class="min-h-11 cursor-pointer">最近删除的图片 · {{ removals.length }} 张</summary>
      <ul class="grid gap-2">
        <li v-for="entry in removals" :key="entry.key" class="flex flex-wrap items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="break-words">{{ kinds[entry.kind] }} · {{ entry.photo.caption || '照片' }}</p>
            <p class="muted text-sm">{{ expiry.format(entry.expiresAt) }} 前可撤销</p>
          </div>
          <button type="button" class="btn btn-quiet" :disabled="busy"
            @click="run(async () => { await restoreImageKitRemoval(entry); message = '照片已恢复。' })">撤销删除</button>
        </li>
      </ul>
    </details>
    <p class="muted">缩略图缓存 {{ stats.thumb.count }} 张 / {{ mb(stats.thumb.bytes) }}</p>
    <p class="muted">原图缓存 {{ stats.original.count }} 张 / {{ mb(stats.original.bytes) }}</p>
    <p v-if="bytes>=imageKitCacheLimit*0.9" class="muted">图片缓存即将达到 200MB，可前往设置清理</p>
    <button type="button" class="btn btn-quiet justify-self-start" :disabled="busy || !bytes"
      @click="run(async () => { await clearImageKitCache(); message = '已清空本机图片缓存。' })">清空图片缓存</button>
    <p class="muted">只清除本机副本，云端原图与记录不受影响。</p>
    <p v-if="error" class="status-error" role="alert">{{ error }}</p>
    <p v-else-if="message" class="status-success" role="status">{{ message }}</p>
  </section>
</template>
