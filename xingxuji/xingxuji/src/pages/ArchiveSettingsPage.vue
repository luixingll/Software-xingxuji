<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Archive, Cloud, Download, HardDrive } from 'lucide-vue-next'
import PageHeader from '../components/PageHeader.vue'
import NotifySettingsEntry from '../components/NotifySettingsEntry.vue'
import ImageKitSettings from '../components/settings/ImageKitSettings.vue'
import { appStore } from '../stores/appStore.js'
import { activeArchiveId, cloudAuthAvailable, cloudUser, createBackupFile, findBackup, listBackups, restoreRecord,
  syncNow, syncStatus } from '../repository/index.ts'
import { activateArchive, createArchive, listArchives, listTrash, purgeTrash } from '../repository/local/index.ts'
import { backupPreview, browseBackup, importBackups } from '../repository/local/backups.ts'
import { exportSnapshot } from '../repository/local/fileExport.ts'
import { disableSync, enableSync, listConflicts, openSyncDecision, planSync, restoreConflict } from '../repository/local/sync.ts'
import { configureWebDav, downloadRemoteBackup, listRemoteBackups, runWebDav, webDavStatus } from '../repository/local/webdav.ts'
import { reconcilePhotoTrash } from '../repository/local/photoFiles.ts'
import { backupTarget, selectBackupTarget } from '../repository/local/backupTarget.ts'
import PrivacySettings from '../components/settings/PrivacySettings.vue'
import PrivacyGate from '../components/settings/PrivacyGate.vue'
import { lockedBackup, isLocked, lockMask } from '../lib/privacy.js'
import { cloudErrorCategory, cloudSyncMessage } from '../utils/requestWithTimeout.js'
import { archiveCloudSession, cloudBound } from '../lib/supabase.js'
import { isNativePlatform } from '../utils/platform.ts'

const labels = { study_record: '专注', book_record: '阅读', sport_record: '运动', movie_record: '观影',
  travel_record: '旅行', social_record: '情谊', essay_record: '随笔', diary_entry: '日记', habit: '习惯', habit_checkins: '习惯打卡',
  tasks: '待办', events: '重要日', wishlist: '愿望', wishlist_logs: '愿望感受', profiles: '档案', contacts: '联系人', conflict_backup: '冲突备份' }
const browsableModules = Object.entries(labels).filter(([key]) => key !== 'profiles' && key !== 'conflict_backup')
const archived = ref([])
const target = ref('')
const name = ref('')
const route = useRoute()
const router = useRouter()
const tab = ref(['privacy','trash','sync'].includes(route.query.tab) ? route.query.tab : 'backup')
const busy = ref(false)
const progress = ref('')
const notice = ref('')
const failure = ref('')
const items = ref([])
const rawTrash = ref([])
const trash = computed(() => rawTrash.value.filter(group => !isLocked(group.table)))
const trashSelection = ref([])
const trashDialog = ref(null)
const trashConfirmation = ref(null)
const rawConflicts = ref([])
const conflicts = computed(() => rawConflicts.value.filter(row => !isLocked(row.entity)))
const remote = ref([])
const sync = ref({ enabled: false, pending: 0 })
const dav = ref({ enabled: false })
const davUser = ref('')
const davSecret = ref('')
const mode = ref('')
const imports = ref([])
const confirmed = ref(false)
const browser = ref(null)
const search = ref('')
const table = ref('')
const browsed = ref([])
const browsePending = ref(false)
const browseError = ref('')
const plan = ref(null)
const preExported = ref(false)
const overwriteDialog = ref(null)
const native = isNativePlatform()
const showCloudSync = computed(() => native && tab.value === 'sync')
const rowText = value => {
  const row = JSON.parse(value)
  return row.title || row.name || row.content?.slice(0, 60) || row.version?.title || '无标题'
}
const bytes = n => n >= 1024 * 1024 ? (n / (1024 * 1024)).toFixed(1) + ' MB' : Math.ceil(n / 1024) + ' KB'
const displayTime = value => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '—'
const summary = computed(() => imports.value.map(({ meta }) => Object.entries(meta.counts).filter(([, count]) => count)
  .map(([key, count]) => `${labels[key] || key} ${count} 条`).join(' · ') + ` · ${meta.photo_files} 个照片文件`))
const trashKey = (table, row) => `${table}:${row.uuid}:${row.deleted_at}`
const trashRows = computed(() => trash.value.flatMap(group => group.rows.map(row => ({
  key: trashKey(group.table, row), table: group.table, uuid: row.uuid, deleted_at: row.deleted_at,
}))))
const selectedTrashRows = computed(() => {
  const selected = new Set(trashSelection.value)
  return trashRows.value.filter(row => selected.has(row.key))
})
const allTrashSelected = computed(() => trashRows.value.length > 0 && selectedTrashRows.value.length === trashRows.value.length)

async function refresh() {
  [archived.value, items.value, rawTrash.value, sync.value, rawConflicts.value, dav.value, target.value] = await Promise.all([
    listArchives(), listBackups(), listTrash(), syncStatus(), listConflicts(), webDavStatus(), backupTarget(),
  ])
  trashSelection.value = selectedTrashRows.value.map(row => row.key)
}

function toggleAllTrash(event) {
  trashSelection.value = event.target.checked ? trashRows.value.map(row => row.key) : []
}

function confirmTrashPurge() {
  if (busy.value || !selectedTrashRows.value.length) return
  trashConfirmation.value = { profile: activeArchiveId.value, rows: selectedTrashRows.value }
  trashDialog.value.showModal()
}

async function permanentlyDeleteTrash() {
  const confirmation = trashConfirmation.value
  if (!confirmation || busy.value) return
  trashDialog.value.close()
  await act(async () => {
    const count = await purgeTrash(confirmation.rows, confirmation.profile)
    notice.value = count ? `已永久删除 ${count} 条记录。` : '所选记录已变更，请重新选择。'
  })
}

async function act(fn, { update = true } = {}) {
  if (busy.value) return
  busy.value = true
  progress.value = ''
  notice.value = ''
  failure.value = ''
  try { await fn() }
  catch (error) {
    failure.value = showCloudSync.value && ['AUTH','NETWORK','SERVER'].includes(cloudErrorCategory(error))
      ? cloudSyncMessage(error) : error.message || '操作失败，请重试。'
  }
  finally {
    if (update) await refresh().catch(error => { failure.value ||= error.message })
    progress.value = ''
    busy.value = false
  }
}

const runBackup = async (share = false) => {
  const result = await createBackupFile({ onProgress: text => { progress.value = text } })
  notice.value = `已备份：${result.id}（${bytes(result.size)} / ${result.meta.photo_files} 个照片文件）`
  if (share) await exportSnapshot(result.id)
  return result
}

function selectMode(value) {
  mode.value = value
  imports.value = []
  confirmed.value = false
  preExported.value = false
}

async function picked(event) {
  const files = [...event.target.files]
  event.target.value = ''
  if (!files.length) return
  await act(async () => {
    imports.value = []
    confirmed.value = false
    if (files.length > (mode.value === 'merge' ? 2 : 1) || files.some(file => !file.name.toLowerCase().endsWith('.zip'))) {
      throw new Error('请选择所选模式允许数量的星序集 ZIP 备份。')
    }
    for (const file of files) {
      progress.value = `正在校验 ${file.name}…`
      const meta = await backupPreview(file)
      imports.value.push({ file, name: file.name, meta })
    }
  }, { update: false })
}

async function selectSaved(item) {
  selectMode('replace')
  const file = await findBackup(item.id)
  imports.value = [{ file, name: item.id, meta: await backupPreview(file) }]
}
async function restore() {
  await act(async () => {
    progress.value = '正在解压并恢复快照…'
    const result = await importBackups(imports.value.map(item => item.file), mode.value, confirmed.value)
    overwriteDialog.value?.close()
    notice.value = `已导入 ${result.added} 条 · 跳过 ${result.skipped} 条 · 失败 ${result.failed} 条` +
      (mode.value === 'replace' && appStore.platform.native ? '。建议重启应用。' : '')
    selectMode('')
  })
}

watch(lockMask, () => {
  browser.value = null
  search.value = table.value = davSecret.value = ''
  trashSelection.value = []
  trashDialog.value?.close()
  overwriteDialog.value?.close()
}, { flush:'sync' })
watch([browser, search, table], async ([file, keyword, module], _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  browsePending.value = Boolean(file)
  browseError.value = ''
  browsed.value = []
  if (!file) return
  try {
    const rows = await browseBackup(file, keyword, module || undefined)
    if (current) browsed.value = rows.filter(row => !isLocked(row.table))
  } catch (error) {
    if (current) browseError.value = error.message || '无法读取快照，请重试。'
  } finally {
    if (current) browsePending.value = false
  }
})

async function prepareSync() {
  await act(async () => {
    plan.value = null
    try { plan.value = await planSync() }
    catch (error) {
      if (cloudErrorCategory(error)!=='AUTH') throw error
      await router.push({ name: 'login', query: { from: 'sync' } })
    }
  })
}

onMounted(() => {
  if (route.query.setup === '1' && cloudUser.value) {
    void prepareSync()
    void router.replace({ name: 'archive-settings', query: { tab: 'sync' } })
  } else void act(async () => {})
})
watch(showCloudSync, visible => {
  if (!visible) { plan.value = null; return }
  if (cloudAuthAvailable && cloudBound.value && !cloudUser.value) {
    void archiveCloudSession().catch(error => { if (showCloudSync.value) failure.value = cloudSyncMessage(error) })
  }
  if (!busy.value) void refresh().catch(error=>{ failure.value=cloudSyncMessage(error) })
},{immediate:true})
watch([activeArchiveId,()=>cloudUser.value?.id],()=>{plan.value=null})
watch(activeArchiveId, () => {
  trashSelection.value = []
  if (trashDialog.value?.open) trashDialog.value.close()
  if (!busy.value) void act(async () => {})
})
</script>

<template>
  <section class="settings-layout">
    <PageHeader :eyebrow-icon="HardDrive" eyebrow-text="本地档案" title="设置" subtitle="管理本机档案、快照与云同步。" />
    <NotifySettingsEntry />
    <div class="panel settings-panel grid">
      <h2>本地档案</h2>
      <label class="field">当前档案
        <select :value="activeArchiveId" :disabled="busy" @change="act(() => activateArchive($event.target.value))">
          <option v-for="item in archived" :key="item.uuid" :value="item.uuid">{{ item.nickname || item.label }}</option>
        </select>
      </label>
      <form class="archive-profile-form flex flex-wrap items-end" @submit.prevent="act(async () => { await createArchive(name); name = ''; notice = '已切换到新档案。' })">
        <label class="field">新档案名称<input v-model="name" required maxlength="40" /></label>
        <button type="submit" class="btn btn-quiet" :disabled="busy">新建并切换</button>
      </form>
      <div v-if="native"><RouterLink class="btn btn-quiet" :to="{name:'welcome',query:{guide:'1'}}">重看引导</RouterLink></div>
    </div>
    <div class="archive-tabs flex flex-wrap" role="tablist" aria-label="设置类别">
      <button v-for="[key, text] in [['backup','数据备份与恢复'],['trash','回收站'],...(native ? [['sync','云同步']] : []),['privacy','隐私']]"
        :key="key" type="button" class="btn" :class="tab === key ? 'btn-primary' : 'btn-quiet'" :aria-selected="tab === key"
        role="tab" @click="tab = key">{{ text }}</button>
    </div>
    <p v-if="failure" class="status-error" role="alert">{{ failure }}</p>
    <p v-else-if="progress || notice" role="status">{{ progress || notice }}</p>

    <PrivacyGate v-if="lockedBackup && tab === 'backup'" title="解锁备份与恢复" />
    <template v-else-if="tab === 'backup'">
      <section class="panel settings-panel grid">
        <h2>本机快照</h2>
        <div v-if="appStore.platform.desktop" class="grid gap-2">
          <p class="muted break-all">备份目录 {{ target || '应用数据 / backups' }}</p>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-quiet" type="button" :disabled="busy" @click="act(() => selectBackupTarget())">选择备份目录</button>
            <button v-if="target" class="btn btn-quiet" type="button" :disabled="busy" @click="act(() => selectBackupTarget(true))">恢复默认目录</button>
          </div>
        </div>
        <div><button class="btn btn-primary" type="button" :disabled="busy" @click="act(() => runBackup())"><Download :size="16" /> 立即备份</button></div>
        <p v-if="items.length" class="muted">导出的快照用于迁移或长期留档，日常无需操作。</p>
        <p v-else class="muted">暂未生成快照。</p>
        <div v-for="item in items" :key="item.id" class="archive-line">
          <span class="break-all">{{ item.id }} <small class="muted">{{ bytes(item.size) }}</small></span>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-quiet" type="button" :disabled="busy"
              @click="act(async () => { browser = await findBackup(item.id) }, { update: false })">浏览快照内容</button>
            <button class="btn btn-quiet" type="button" :disabled="busy" @click="act(() => exportSnapshot(item.id))">导出到文件</button>
            <button class="btn btn-quiet" type="button" :disabled="busy" @click="act(() => selectSaved(item))">整库恢复</button>
          </div>
        </div>
      </section>
      <section v-if="native" class="panel settings-panel grid">
        <h2>坚果云快照备份</h2>
        <p class="muted">上次上传 {{ displayTime(dav.lastUpload) }} · 远端 {{ dav.count || 0 }} 份</p>
        <p v-if="dav.error" class="status-error">{{ dav.error }}</p>
        <template v-if="!dav.enabled">
          <form class="grid gap-2" @submit.prevent="act(async () => { await configureWebDav(davUser, davSecret, true); davSecret = ''; notice = '已开启坚果云快照上传。' })">
            <label class="field">坚果云账号<input v-model="davUser" required autocomplete="username" /></label>
            <label class="field">应用密码<input v-model="davSecret" required type="password" autocomplete="off" /></label>
            <div><button type="submit" class="btn btn-primary" :disabled="busy">同步备份到坚果云</button></div>
          </form>
        </template>
        <div v-else class="flex flex-wrap gap-2">
          <button class="btn btn-quiet" :disabled="busy" @click="act(async () => { remote = await listRemoteBackups() })">从云端拉取</button>
          <button class="btn btn-quiet" :disabled="busy" @click="act(async () => { runWebDav(); await runBackup() })">生成并上传快照</button>
          <button class="btn btn-quiet" :disabled="busy" @click="act(() => configureWebDav('', '', false))">关闭上传</button>
        </div>
        <div v-for="id in remote" :key="id" class="archive-line">
          <span class="break-all">{{ id }}</span>
          <button class="btn btn-quiet" :disabled="busy" @click="act(async () => {
            const result = await downloadRemoteBackup(id)
            tab = 'backup'; selectMode('replace'); imports = [{ ...result, name: id }]
            notice = '快照已下载并校验。'
          })">下载并校验</button>
        </div>
      </section>
      <section v-if="browser" class="panel settings-panel grid">
        <div class="archive-line"><h2>快照记录</h2><button class="btn btn-quiet" type="button" @click="browser = null">关闭</button></div>
        <div class="flex flex-wrap gap-2">
          <label class="field">模块<select v-model="table"><option value="">全部</option><option v-for="[key, label] in browsableModules" :key="key" :value="key">{{ label }}</option></select></label>
          <label class="field">搜索<input v-model.lazy="search" type="search" placeholder="日期或关键词" /></label>
        </div>
        <p v-if="browsePending" class="muted" role="status">正在读取快照…</p>
        <p v-else-if="browseError" class="status-error" role="alert">{{ browseError }}</p>
        <p v-else-if="!browsed.length" class="muted">没有符合条件的记录。</p>
        <div v-for="row in browsed" :key="row.table + row.uuid" class="archive-line">
          <span>{{ row.date }} · {{ labels[row.table] }} · {{ row.summary }}</span>
        </div>
      </section>
      <section class="panel settings-panel grid">
        <h2>导入恢复</h2>
        <div class="flex flex-wrap gap-2">
          <button class="btn" :class="mode === 'replace' ? 'btn-primary' : 'btn-quiet'" :disabled="busy" @click="selectMode('replace')">整包覆盖</button>
          <button class="btn" :class="mode === 'merge' ? 'btn-primary' : 'btn-quiet'" :disabled="busy" @click="selectMode('merge')">合并原有数据</button>
        </div>
        <template v-if="mode">
          <p class="muted">选择星序集导出的{{ mode === 'merge' ? ' 1–2 个' : ' 1 个' }} ZIP。包内需含 meta.json、相同版本的数据与照片清单。</p>
          <input class="field" type="file" accept=".zip,application/zip" :multiple="mode === 'merge'" :disabled="busy" aria-label="选择星序集备份 ZIP" @change="picked" />
        </template>
        <template v-if="imports.length">
          <p v-for="(item, index) in imports" :key="item.name">{{ item.name }} · {{ displayTime(item.meta.created_at) }}<br />{{ summary[index] }}</p>
          <template v-if="mode === 'replace'">
            <div><button class="btn btn-primary" type="button" :disabled="busy" @click="confirmed = false; overwriteDialog.showModal()">检查并覆盖</button></div>
            <dialog ref="overwriteDialog" class="panel archive-confirm p-4" aria-label="覆盖风险确认" @cancel="busy && $event.preventDefault()">
              <div class="grid gap-3">
                <h3>确认覆盖全部档案？</h3>
                <p>将使用 {{ displayTime(imports[0].meta.created_at) }} 的备份覆盖当前全部数据。</p>
                <p>{{ summary[0] }}</p>
                <p>上传的数据会覆盖当前全部数据，请先保存好原来的数据；建议先导出一份当前备份。</p>
                <button class="btn btn-quiet justify-self-start" type="button" :disabled="busy" @click="act(async () => { await runBackup(true); preExported = true })">
                  {{ preExported ? '再次导出当前备份' : '先导出当前备份' }}
                </button>
                <label class="acknowledge"><input v-model="confirmed" type="checkbox" :disabled="busy" /> 我已备份原数据</label>
                <p v-if="failure" class="status-error" role="alert">{{ failure }}</p>
                <div class="flex flex-wrap gap-2">
                  <button class="btn btn-quiet" type="button" :disabled="busy" @click="overwriteDialog.close()">取消</button>
                  <button class="btn btn-primary" type="button" :disabled="busy || !confirmed" @click="restore">确认覆盖全部数据</button>
                </div>
              </div>
            </dialog>
          </template>
          <template v-else>
            <p>合并当前档案的数据，重复记录以当前库为准。</p>
            <div><button class="btn btn-primary" type="button" :disabled="busy" @click="restore">开始合并</button></div>
          </template>
        </template>
      </section>
    </template>

    <section v-if="tab === 'trash'" class="panel settings-panel grid">
      <h2><Archive :size="18" class="inline" /> 回收站</h2><p class="muted">已删除的记录保留 30 天。</p>
      <p v-if="!trash.length" class="muted">回收站为空。</p>
      <div v-else class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label class="acknowledge">
          <input type="checkbox" :checked="allTrashSelected" :indeterminate="selectedTrashRows.length > 0 && !allTrashSelected"
            :disabled="busy" @change="toggleAllTrash" /> 全选
        </label>
        <span class="muted tabular-nums" aria-live="polite">已选 {{ selectedTrashRows.length }} / {{ trashRows.length }} 条</span>
        <button class="btn btn-danger" type="button" :disabled="busy || !selectedTrashRows.length" @click="confirmTrashPurge">永久删除</button>
      </div>
      <template v-for="group in trash" :key="group.table">
        <h3>{{ labels[group.table] }}</h3>
        <div v-for="row in group.rows" :key="row.uuid" class="archive-line trash-line">
          <label class="acknowledge">
            <input v-model="trashSelection" type="checkbox" :value="trashKey(group.table, row)" :disabled="busy" />
            <span>{{ rowText(row.data) }} · {{ row.record_date }}</span>
          </label>
          <button class="btn btn-quiet" type="button" :disabled="busy" @click="act(async () => {
            await restoreRecord(row.uuid); await reconcilePhotoTrash(); notice = '已恢复记录。'
          })">恢复</button>
        </div>
      </template>
      <dialog ref="trashDialog" class="panel p-4 archive-confirm" aria-labelledby="trash-purge-title" @close="trashConfirmation = null">
        <div class="grid gap-3">
          <h2 id="trash-purge-title">永久删除 {{ trashConfirmation?.rows.length }} 条记录？</h2>
          <p>所选记录和关联的本机照片将被清除，删除后无法从回收站恢复。</p>
          <p v-if="trashConfirmation?.rows.some(row => ['habit', 'wishlist'].includes(row.table))" class="muted">
            所选习惯或愿望下已删除的关联记录也会一并清除。
          </p>
          <div class="flex flex-wrap justify-end gap-2">
            <button class="btn btn-quiet" type="button" autofocus @click="trashDialog.close()">取消</button>
            <button class="btn btn-danger" type="button" :disabled="busy" @click="permanentlyDeleteTrash">确认永久删除</button>
          </div>
        </div>
      </dialog>
    </section>

    <section v-if="showCloudSync" class="panel settings-panel grid">
      <h2><Cloud :size="18" class="inline" /> 云同步</h2>
      <p>待同步 {{ sync.pending }} 条 · 上次同步 {{ displayTime(sync.lastSync) }}</p>
      <p v-if="sync.error" class="status-error" role="alert">{{ sync.error }}</p>
      <div class="flex flex-wrap gap-2">
        <button v-if="!sync.enabled" class="btn btn-primary" :disabled="busy || !cloudAuthAvailable" @click="prepareSync">{{ !cloudUser && !cloudBound ? '登录并启用云同步' : failure ? '重试启用云同步' : '启用云同步' }}</button>
        <template v-else>
          <button class="btn btn-primary" :disabled="busy" @click="act(async () => { await syncNow({manual:true}); notice = '同步完成。' })">{{ sync.retryable ? '重试' : '立即同步' }}</button>
          <button class="btn btn-quiet" :disabled="busy" @click="act(async () => {
            if (!(await disableSync()).wechatPaused) notice = '本机云同步已关闭。若已启用微信提醒，请联网后在网页版关闭。'
          })">关闭云同步</button>
          <RouterLink v-if="sync.needsLogin" class="btn btn-quiet"
            :to="{ name: 'login', query: { from: 'sync' } }">重新登录</RouterLink>
        </template>
      </div>
      <p v-if="!cloudAuthAvailable" class="muted">当前版本未配置云同步服务。</p>
      <div v-if="plan" class="archive-warning">
        <p>{{ plan.existing ? '恢复当前档案的云同步，联网后继续上传未完成的记录和照片。' : plan.cloud && plan.local ? '本机和云端都有记录。将先生成本机快照，再同步未冲突的记录。' :
          plan.cloud ? '云端已有记录，是否从云端导入历史数据？' : '可以同步当前档案中的记录和照片缩略图。' }}</p>
        <button class="btn btn-primary" :disabled="busy" @click="act(async () => {
          const { synced } = await enableSync(plan)
          plan = null
          notice = synced ? '已启用云同步。' : '已启用云同步，仍有记录等待同步。'
        })">确认启用</button>
        <button class="btn btn-quiet" :disabled="busy" @click="plan = null">取消</button>
      </div>
      <h3>冲突备份</h3>
      <p v-if="!conflicts.length" class="muted">暂无冲突版本。</p>
      <div v-for="row in conflicts" :key="row.uuid" class="archive-line">
        <span>{{ labels[row.entity] }} · {{ rowText(row.data) }} · {{ displayTime(row.created_at) }}</span>
        <button v-if="row.source === 'decision'" class="btn btn-quiet" :disabled="busy || !sync.enabled"
          @click="act(() => openSyncDecision(row.uuid), { update: false })">处理冲突</button>
        <button v-else class="btn btn-quiet" :disabled="busy"
          @click="act(async () => { await restoreConflict(row.uuid); notice = '已恢复此版本。' })">恢复此版本</button>
      </div>
    </section>
    <ImageKitSettings v-if="showCloudSync && cloudAuthAvailable" />

    <PrivacySettings v-if="tab === 'privacy'" />
  </section>
</template>

<style scoped>
.archive-profile-form, .archive-tabs, .archive-field-group { gap: var(--settings-field-gap); }
.archive-tabs { display:grid; grid-auto-flow:column; grid-template-columns: minmax(max-content,1.8fr); grid-auto-columns:minmax(max-content,1fr); gap:clamp(4px,1.6vw,12px); }
.archive-tabs .btn { padding-inline:clamp(4px,1.5vw,16px); white-space:nowrap; }
@media(max-width:350px) { .archive-tabs { grid-template-columns:1fr 1fr; grid-auto-flow:row; } }
.archive-profile-form .field { flex: 1 1 11rem; }
.archive-line { display: flex; flex-wrap: wrap; justify-content: space-between; gap: .5rem; align-items: center; border-top: 1px solid var(--line); padding-top: .65rem; min-width: 0; }
.archive-line > span { overflow-wrap: anywhere; min-width: 0; }
.trash-line .acknowledge { flex: 1; min-width: 10rem; overflow-wrap: anywhere; }
.trash-line input { flex: none; }
.archive-warning { display: grid; justify-items: start; gap: .65rem; border: 1px solid var(--line); border-radius: .7rem; padding: .75rem; }
.acknowledge { display: flex; align-items: center; gap: .5rem; min-height: 44px; }
.btn { min-height: 44px; }
.archive-confirm { width: min(34rem, calc(100% - 2rem)); max-height: 85dvh; margin: auto; overflow: auto; }
.archive-confirm::backdrop { background: rgb(0 0 0 / 42%); }
</style>
