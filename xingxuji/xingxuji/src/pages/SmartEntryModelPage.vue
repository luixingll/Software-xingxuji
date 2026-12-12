<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import CenteredDialog from '../components/CenteredDialog.vue'
import { isNativeApp } from '../utils/platform.ts'
import { useModelManager } from '../lib/ai/useModelManager.js'
import { releaseArchiveModel } from '../lib/ai/archiveInference.js'
import { useVoiceModel } from '../lib/ai/useVoiceModel.js'

const manager=useModelManager()
const route=useRoute()
const { state,statusLabel }=manager
const confirmOpen=ref(false)
const error=ref('')
const working=ref(false)
const voice=useVoiceModel()
const voiceState=voice.state
const voiceBusy=voice.busy
const voiceDelete=ref(false)
const voiceStatus=computed(()=>({
  missing:'尚未下载', downloading:'正在下载语音包', verifying:'正在校验 SHA-256',
  extracting:'正在解压', ready:'已下载并校验，可离线使用',
}[voiceState.phase]))
const blocked=computed(()=>!state.initialized||!state.supported||state.busy||working.value)
const canDownload=computed(()=>!blocked.value && !['ready','paused'].includes(state.status))
const canDelete=computed(()=>!blocked.value && (state.installed||state.hasPartial||['damaged','paused'].includes(state.status)))
const hashLabel=computed(()=>({valid:'校验通过',invalid:'模型损坏',unknown:'尚未校验'}[state.hash]))

onMounted(()=>void manager.initialize())

async function perform(action) {
  if (working.value || state.busy) return
  working.value=true
  error.value=''
  try {
    await releaseArchiveModel()
    await action()
  } catch(cause) { error.value=cause.message }
  finally { working.value=false }
}

async function confirmDelete() {
  if (!confirmOpen.value) return
  confirmOpen.value=false
  if (canDelete.value) await perform(manager.deleteModel)
}

async function changeModel(event) {
  const id = event.target.value
  event.target.value = state.selectedId
  if (id !== state.selectedId) await perform(() => manager.selectModel(id))
}
</script>

<template>
  <div class="grid gap-4">
    <PageHeader :title="route.meta.title" :show-back="!isNativeApp()" shared-back :back-to="route.meta.backTo" back-label="智能拾录" />
    <section class="panel grid gap-4 p-5" aria-label="本地模型">
      <label v-if="state.models.length" class="field">
        选择模型
        <select :value="state.selectedId" :disabled="blocked"
          @change="changeModel">
          <option v-for="model in state.models" :key="model.id" :value="model.id">{{ model.display_name }}</option>
        </select>
      </label>
      <dl class="grid gap-3 sm:grid-cols-2">
        <div><dt class="muted text-sm">量化版本</dt><dd>Q4_K_M</dd></div>
        <div><dt class="muted text-sm">文件大小</dt><dd>{{ state.model ? (state.model.file_size_bytes/1e9).toFixed(2)+' GB' : '—' }}</dd></div>
        <div><dt class="muted text-sm">本地哈希校验状态</dt><dd>{{ hashLabel }}</dd></div>
      </dl>
      <p role="status">{{ state.initialized ? state.supported ? statusLabel : '本机推理运行时不可用' : '正在读取模型状态…' }}</p>
      <div v-if="['downloading','paused','verifying'].includes(state.status)" class="grid gap-1">
        <progress class="w-full" :aria-label="state.status==='verifying'?'模型校验进度':'模型下载进度'" max="1" :value="state.progress" />
        <span class="muted text-sm">{{ (state.progress*100).toFixed(1) }}%</span>
      </div>
      <div class="flex flex-wrap gap-2" aria-label="模型操作">
        <button type="button" class="btn btn-primary" :disabled="!canDownload" @click="perform(manager.download)">下载</button>
        <button type="button" class="btn btn-quiet" :disabled="state.status!=='downloading'" @click="manager.pause">暂停</button>
        <button type="button" class="btn btn-quiet" :disabled="blocked||state.status!=='paused'" @click="perform(manager.resume)">续传</button>
        <button type="button" class="btn btn-quiet" :disabled="blocked||!state.installed" @click="perform(manager.verify)">校验</button>
        <button type="button" class="btn btn-quiet" :disabled="!canDelete" @click="confirmOpen=true">删除</button>
      </div>
      <p v-if="error || state.error" class="status-error" role="alert">{{ error || state.error }}</p>
    </section>
    <section v-if="voice.available" class="panel grid gap-3 p-5" aria-label="离线语音包">
      <h2>中文离线语音包</h2>
      <p class="muted text-sm">约 42 MB，首次下载需要联网。</p>
      <p role="status">{{ voiceStatus }}</p>
      <div v-if="voiceBusy" class="grid gap-1">
        <progress v-if="voiceState.phase==='extracting'" class="w-full" aria-label="语音包解压中" />
        <template v-else>
          <progress class="w-full" :aria-label="voiceStatus" :max="voiceState.total || 1" :value="voiceState.bytes" />
          <span class="muted text-sm">{{ Math.floor(100 * voiceState.bytes / (voiceState.total || 1)) }}%</span>
        </template>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="btn btn-primary" :disabled="voiceBusy || voiceState.phase==='ready'" @click="voice.download">下载语音包</button>
        <button type="button" class="btn btn-quiet" :disabled="voiceBusy || voiceState.phase!=='ready'" @click="voiceDelete=true">删除语音包</button>
      </div>
      <p v-if="voiceState.error" class="status-error" role="alert">{{ voiceState.error }}</p>
    </section>
    <CenteredDialog v-if="voiceDelete" title="删除离线语音包？" @close="voiceDelete=false">
      <p class="muted">下次使用语音输入需要重新联网下载。</p>
      <div class="centered-dialog-actions">
        <button type="button" class="btn btn-quiet" autofocus @click="voiceDelete=false">取消</button>
        <button type="button" class="btn btn-danger" @click="voiceDelete=false; voice.remove()">确认删除</button>
      </div>
    </CenteredDialog>
    <CenteredDialog v-if="confirmOpen" title="删除本地模型？" @close="confirmOpen=false">
      <p class="muted">将清除 {{ state.model?.display_name }} 的本地文件和下载缓存。</p>
      <div class="centered-dialog-actions">
        <button type="button" class="btn btn-quiet" autofocus @click="confirmOpen=false">取消</button>
        <button type="button" class="btn btn-danger" @click="confirmDelete">确认删除</button>
      </div>
    </CenteredDialog>
  </div>
</template>
