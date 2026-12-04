<script setup>
import { onMounted, ref, shallowRef } from 'vue'
import { Download, X } from 'lucide-vue-next'
import { archiveOlderEntries } from '../repository/index.ts'
import { applyWebBackup, exportWebArchive, listWebBackups, prepareWebZip } from '../repository/cloud/backup.ts'
import { downloadBlob } from '../repository/local/fileExport.ts'
import { localDate } from '../lib/dates.js'
import DatePickerWithCalendar from './DatePickerWithCalendar.vue'
import LoadState from './LoadState.vue'

const emit = defineEmits(['close'])
const dialog = ref()
const busy = ref(false)
const loading = ref(true)
const backups = shallowRef([])
const pending = shallowRef()
const listError = ref('')
const error = ref('')
const notice = ref('')
const progress = ref('')
const cutoff = ref('')
const archiveConfirmed = ref(false)

async function refresh() {
  listError.value = ''
  loading.value = true
  try { backups.value = await listWebBackups() }
  catch { listError.value = '暂时无法读取云端备份。' }
  finally { loading.value = false }
}
onMounted(() => { dialog.value.showModal(); void refresh() })

async function perform(fn) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  progress.value = ''
  try { await fn() }
  catch (cause) { error.value = cause.message || '操作失败，请重试。' }
  finally { busy.value = false }
}

const download = () => perform(async () => {
  const blob = await exportWebArchive(text => { progress.value = text })
  downloadBlob(blob, 'xingxuji_backup_' + localDate().replaceAll('-','') + '.zip')
  notice.value = '已导出迁移备份。'
})

function chooseFile(event) {
  const [file] = event.target.files
  event.target.value = ''
  if (!file) return
  pending.value = undefined
  void perform(async () => {
    progress.value = '正在解压并校验快照…'
    pending.value = { action:'import', label:file.name, data:{payload:await prepareWebZip(file)} }
  })
}
function select(task) { pending.value = { action:'restore', label: task.path.split('/').at(-1), data:{path:task.path} } }
const restore = () => perform(async () => {
  const task = pending.value
  if (!task) return
  const restored = await applyWebBackup(task.action,task.data)
  pending.value = undefined
  notice.value = `已恢复 ${restored} 条记录。`
  await refresh()
})
const archive = () => {
  if (!archiveConfirmed.value) { archiveConfirmed.value = true; return }
  void perform(async () => {
    const count = await archiveOlderEntries(cutoff.value)
    notice.value = `已归档 ${count} 条记录。`
    archiveConfirmed.value = false
  })
}
</script>

<template>
  <dialog ref="dialog" class="panel backup-dialog" aria-labelledby="web-backup-title" @cancel.prevent="!busy && emit('close')">
    <div class="dialog-heading">
      <h2 id="web-backup-title">数据备份与归档</h2>
      <button class="icon-btn" type="button" aria-label="关闭备份" :disabled="busy" @click="emit('close')"><X :size="20" /></button>
    </div>
    <div class="backup-buttons">
      <button class="btn btn-primary" type="button" :disabled="busy" @click="download"><Download :size="17" />导出 ZIP</button>
      <span class="muted">用于迁移或长期留档，日常无需操作。</span>
    </div>
    <label class="field">导入星序集 ZIP<input type="file" accept=".zip,application/zip" :disabled="busy" @change="chooseFile" /></label>
    <h3>从备份恢复</h3>
    <LoadState v-if="loading" state="loading" />
    <LoadState v-else-if="listError" state="error" :message="listError" @retry="refresh" />
    <LoadState v-else-if="!backups.length" state="empty" message="暂无云端备份。" />
    <ul v-else class="web-backup-list">
      <li v-for="item in backups" :key="item.path">
        <span>{{ item.path.split('/').at(-1) }}</span>
        <button class="btn btn-quiet" type="button" :disabled="busy" @click="select(item)">选择恢复</button>
      </li>
    </ul>
    <div v-if="pending" class="backup-confirm">
      <p>{{ pending.label }}</p>
      <p class="muted">系统会先备份当前数据，再合并缺少的记录。</p>
      <button class="btn btn-primary" type="button" :disabled="busy" @click="restore">确认合并</button>
      <button class="btn btn-quiet" type="button" :disabled="busy" @click="pending = undefined">取消</button>
    </div>
    <form class="backup-archive grid gap-2" @submit.prevent="archive">
      <h3>归档旧记录</h3>
      <DatePickerWithCalendar v-model="cutoff" label="归档日期" :max="localDate()" required
        @update:model-value="archiveConfirmed = false" />
      <button class="btn btn-quiet justify-self-start" type="submit" :disabled="busy || !cutoff">{{ archiveConfirmed ? '确认归档' : '归档' }}</button>
    </form>
    <p v-if="busy" role="status" class="muted">{{ progress || '正在处理…' }}</p>
    <p v-else-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" class="status-error" role="alert">{{ error }}</p>
  </dialog>
</template>

<style scoped>
.backup-dialog { max-height:90dvh; overflow:auto; }
.web-backup-list { display:grid; gap:.45rem; }
.web-backup-list li { display:flex; flex-wrap:wrap; gap:.5rem; align-items:center; justify-content:space-between; overflow-wrap:anywhere; }
</style>
