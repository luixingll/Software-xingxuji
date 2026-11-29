<script setup>
import { appStore } from '../../stores/appStore.js'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, GripVertical, ImagePlus, RotateCcw, Trash2 } from 'lucide-vue-next'
import { prepareRecordPhoto } from '../../lib/photos.js'
import { discardRecordPhotos, normalizePhotoImages, releasePhotoImages, resolvePhotoImages, uploadRecordPhoto } from '../../repository/index.ts'
import { safeImageUrl } from './recordKinds.js'

const props = defineProps({
  images: { type: Array, default: () => [] },
  kind: { type: String, required: true },
  recordId: { type: String, required: true },
  limit: { type: Number, required: true },
  heading: { type:String, default:'' },
  disabled: Boolean,
  preserveDraft: Boolean,
  stagedPaths: { type: Array, default: () => [] },
})
const emit = defineEmits(['busy', 'change'])
const label = computed(() => props.heading || (({ movie: '观影照片', trip: '旅行照片', social: '情谊照片', 'wish-cover': '封面图', diary: '日记照片' })[props.kind] ?? '记录照片'))
const fileInput = ref(null)
const picking = ref(false)
const addError = ref('')
const link = ref('')
const grabbed = ref(null)
const dropTarget = ref(null)
let sequence = 0
let running = false
let disposed = false
let committing = false
let resolved = []

function createItem(photo = null, file = null) {
  return {
    key: ++sequence,
    photo,
    file,
    blob: null,
    preview: photo?.path ? '' : (photo?.url ?? ''),
    localPreview: '',
    caption: photo?.caption ?? '',
    state: photo ? 'ready' : 'queued',
    staged: Boolean(photo?.path && props.stagedPaths.includes(photo.path)),
    progress: null,
    error: '',
  }
}

const items = ref(normalizePhotoImages(props.images).map(photo => createItem(photo)))
const runningStates = new Set(['queued', 'compressing', 'uploading', 'removing'])
const busy = computed(() => picking.value || items.value.some(item => runningStates.has(item.state)))
const transfers = computed(() => items.value.filter(item => item.file || item.staged))
const uploadsDone = computed(() => transfers.value.filter(item => item.state === 'ready').length)
const activeLabels = { queued: '等待上传', compressing: '正在压缩', uploading: '正在上传', removing: '正在删除' }
watch(busy, active => emit('busy', active), { immediate: true })
const selection = computed(() => items.value.filter(item => item.state === 'ready').map(({ photo, caption }) => ({ ...photo, caption: caption.trim() })))
if (props.preserveDraft) {
  watch(() => JSON.stringify(selection.value), value => emit('change', JSON.parse(value)), { flush: 'sync' })
}

onMounted(async () => {
  const existing = [...items.value]
  if (!existing.some(item => item.photo?.path)) return
  try {
    const previews = await resolvePhotoImages(props.kind, existing.map(item => item.photo))
    if (disposed) {
      releasePhotoImages(previews)
      return
    }
    resolved = previews
    const byPath = new Map(previews.filter(photo => photo.path).map(photo => [photo.path, photo]))
    for (const item of existing) {
      if (!item.photo?.path) continue
      const photo = byPath.get(item.photo.path)
      item.preview = photo?.url ?? ''
      item.previewManaged = Boolean(photo?.managed)
    }
  } catch {
    // Persisted selections can still be edited if a preview is temporarily unavailable.
  }
})

function forget(item) {
  if (item.localPreview) URL.revokeObjectURL(item.localPreview)
  items.value = items.value.filter(candidate => candidate.key !== item.key)
}

async function discard() {
  if (committing) return
  const staged = items.value.filter(item => item.staged && item.state !== 'removing')
  if (!staged.length) return
  for (const item of staged) item.state = 'removing'
  try {
    await discardRecordPhotos(props.kind, props.recordId, staged.map(item => item.photo))
    staged.forEach(forget)
  } catch (error) {
    for (const item of staged) item.state = 'ready'
    throw error
  }
}

function cleanupInBackground() {
  void discard().catch(() => {})
}

onBeforeUnmount(() => {
  disposed = true
  for (const item of items.value) {
    if (item.localPreview) URL.revokeObjectURL(item.localPreview)
  }
  releasePhotoImages(resolved)
  if (!props.preserveDraft) cleanupInBackground()
})

async function processQueue() {
  if (running || disposed) return
  running = true
  try {
    for (let item; !disposed && (item = items.value.find(candidate => candidate.state === 'queued'));) {
      try {
        if (!item.blob) {
          item.state = 'compressing'
          item.blob = await prepareRecordPhoto(item.file)
          if (disposed) break
          item.localPreview = URL.createObjectURL(item.blob)
          item.preview = item.localPreview
        }
        item.state = 'uploading'
        item.photo = await uploadRecordPhoto(props.kind, props.recordId, item.blob, progress => {
          item.progress = Number.isFinite(progress) && progress > 0 && progress < 100 ? progress : null
        })
        item.staged = true
        item.state = 'ready'
        item.blob = null
        item.file = null
        if (disposed) {
          if (props.preserveDraft) void discardRecordPhotos(props.kind, props.recordId, [item.photo]).catch(() => {})
          else cleanupInBackground()
        }
      } catch (error) {
        item.state = 'failed'
        item.error = error.message || '上传失败，请重试。'
      }
    }
  } finally {
    running = false
  }
}

function chooseFiles(event) {
  const files = [...event.target.files]
  event.target.value = ''
  queueFiles(files)
}

function queueFiles(files) {
  if (disposed || props.disabled || !files.length) return
  const available = Math.max(0, props.limit - items.value.length)
  addError.value = files.length > available ? `最多添加 ${props.limit} 张，超出的图片未加入。` : ''
  items.value.push(...files.slice(0, available).map(file => createItem(null, file)))
  void processQueue()
}

async function selectImages() {
  if (!appStore.platform.native) { fileInput.value.click(); return }
  if (picking.value || props.disabled) return
  const available = props.limit - items.value.length
  if (available < 1) return
  addError.value = ''
  picking.value = true
  try {
    const { Camera, MediaTypeSelection } = await import('@capacitor/camera')
    const { results } = await Camera.chooseFromGallery({
      mediaType: MediaTypeSelection.Photo, allowMultipleSelection: available > 1, limit: available,
    })
    let failed = false
    for (const image of results.slice(0, available)) {
      if (disposed) return
      try {
        if (!image.webPath) throw new Error()
        const response = await fetch(image.webPath)
        if (!response.ok) throw new Error()
        const blob = await response.blob()
        queueFiles([new File([blob], 'album-photo', { type: blob.type.startsWith('image/') ? blob.type : 'image/jpeg' })])
      } catch { failed = true }
    }
    if (failed) addError.value = '部分照片无法读取，请重新选择。'
  } catch (cause) {
    if (!/cancel/i.test(cause?.code || cause?.message || '')) addError.value = '暂时无法打开相册，请重试。'
  } finally { picking.value = false }
}

function addLink() {
  if (props.disabled) return
  if (items.value.length >= props.limit) {
    addError.value = `最多添加 ${props.limit} 张照片。`
    return
  }
  const url = safeImageUrl(link.value.trim())
  if (!url) {
    addError.value = '请输入以 http 或 https 开头的图片链接。'
    return
  }
  if (items.value.some(item => !item.photo?.path && item.photo?.url === url)) {
    addError.value = '这张图片已在列表中。'
    return
  }
  items.value.push(createItem({ url, path: null, caption: '' }))
  link.value = ''
  addError.value = ''
}

function retry(item) {
  item.state = 'queued'
  item.progress = null
  item.error = ''
  void processQueue()
}

async function remove(item) {
  if (!item.staged) {
    forget(item)
    return
  }
  item.state = 'removing'
  item.error = ''
  try {
    await discardRecordPhotos(props.kind, props.recordId, [item.photo])
    forget(item)
  } catch (error) {
    item.state = 'ready'
    item.error = error.message || '暂时无法删除这张照片，请重试。'
  }
}

function move(key, index) {
  const from = items.value.findIndex(item => item.key === key)
  if (props.disabled || from < 0 || index < 0 || index >= items.value.length || index === from) return
  const sorted = items.value.slice()
  const [item] = sorted.splice(from, 1)
  sorted.splice(index, 0, item)
  items.value = sorted
}

function startDrag(event, key) {
  if (props.disabled) return
  grabbed.value = key
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', String(key))
}

function clearDrag() {
  grabbed.value = null
  dropTarget.value = null
}

function drop(key) {
  if (grabbed.value !== null) move(grabbed.value, items.value.findIndex(item => item.key === key))
  clearDrag()
}

function startTouch(event, key) {
  if (props.disabled || event.pointerType === 'mouse') return
  grabbed.value = key
  event.currentTarget.setPointerCapture(event.pointerId)
}

function moveTouch(event) {
  if (grabbed.value === null || event.pointerType === 'mouse') return
  const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-photo-key]')
  dropTarget.value = target ? Number(target.dataset.photoKey) : null
}

function endTouch(event) {
  if (event.pointerType === 'mouse') return
  if (dropTarget.value !== null) drop(dropTarget.value)
  else clearDrag()
}

function beginSave({ readyOnly = false } = {}) {
  if (busy.value) throw new Error('请等照片处理完成后再保存。')
  if (!readyOnly && items.value.some(item => item.state !== 'ready')) throw new Error('请重试上传失败的照片，或移除后再保存。')
  if (items.value.length > Math.max(props.limit, props.images.length)) throw new Error(`请保留最多 ${props.limit} 张照片后再保存。`)
  committing = true
  return selection.value
}

function finishSave(success) {
  committing = false
  if (success) for (const item of items.value) item.staged = false
  if (disposed && !success && !props.preserveDraft) cleanupInBackground()
}

defineExpose({ beginSave, finishSave, discard })
</script>

<template>
  <fieldset class="photo-uploader" :disabled="disabled">
    <legend>{{ label }}</legend>
    <div class="photo-uploader-toolbar">
      <input ref="fileInput" class="sr-only" type="file" accept="image/*" :multiple="limit > 1" tabindex="-1"
        :aria-label="`选择${label}`" @change="chooseFiles" />
      <button type="button" class="btn btn-quiet" :disabled="picking || items.length >= limit" @click="selectImages">
        <ImagePlus :size="17" aria-hidden="true" /> 选择照片
      </button>
      <span class="muted">{{ items.length }} / {{ limit }} 张</span>
    </div>

    <details v-if="kind === 'trip' || kind === 'wish-cover'" class="photo-link">
      <summary>添加图片链接</summary>
      <div class="photo-link-form">
        <input v-model="link" class="field" inputmode="url" maxlength="2048" placeholder="https://" :aria-label="`${label}链接`"
          @keydown.enter.prevent="addLink" />
        <button type="button" class="btn btn-quiet" :disabled="items.length >= limit" @click="addLink">添加</button>
      </div>
    </details>
    <p v-if="addError" class="status-error" role="alert">{{ addError }}</p>
    <p v-if="transfers.length && uploadsDone !== transfers.length" class="muted photo-transfer-count" role="status">
      已上传 {{ uploadsDone }} / {{ transfers.length }} 张
    </p>

    <ol v-if="items.length" class="photo-list">
      <li v-for="(item, index) in items" :key="item.key" class="photo-item" :data-photo-key="item.key"
        :class="{ 'is-target': dropTarget === item.key && grabbed !== item.key }"
        @dragover.prevent="grabbed !== null && (dropTarget = item.key)" @drop.prevent="drop(item.key)">
        <div class="photo-preview">
          <div v-if="runningStates.has(item.state)" class="photo-skeleton" aria-hidden="true"></div>
          <img v-else-if="item.preview && (appStore.platform.web || item.previewManaged || item.preview.startsWith('blob:'))" :src="item.preview" alt="" loading="lazy" referrerpolicy="no-referrer"
            @error="item.preview = ''" />
          <div v-else class="muted photo-placeholder">暂无预览</div>
          <div v-if="runningStates.has(item.state)" class="photo-stage">
            <span>{{ activeLabels[item.state] }}</span>
            <progress v-if="item.state === 'compressing' || item.state === 'uploading'"
              :value="item.progress ?? undefined" max="100" :aria-label="`第 ${index + 1} 张照片${activeLabels[item.state]}`" />
          </div>
        </div>

        <div class="photo-item-fields">
          <div class="photo-item-tools">
            <span class="photo-grip" title="拖动排序" aria-hidden="true" :draggable="!disabled && items.length > 1"
              @dragstart="startDrag($event, item.key)" @dragend="clearDrag"
              @pointerdown="startTouch($event, item.key)" @pointermove="moveTouch" @pointerup="endTouch" @pointercancel="clearDrag">
              <GripVertical :size="16" />
            </span>
            <button class="photo-tool" type="button" :disabled="index === 0" :aria-label="`将第 ${index + 1} 张照片前移`"
              @click="move(item.key, index - 1)"><ArrowUp :size="16" aria-hidden="true" /></button>
            <button class="photo-tool" type="button" :disabled="index === items.length - 1" :aria-label="`将第 ${index + 1} 张照片后移`"
              @click="move(item.key, index + 1)"><ArrowDown :size="16" aria-hidden="true" /></button>
            <button class="photo-tool photo-remove" type="button" :aria-label="`删除第 ${index + 1} 张照片`"
              :disabled="['compressing', 'uploading', 'removing'].includes(item.state)" @click="remove(item)">
              <Trash2 :size="16" aria-hidden="true" />
            </button>
          </div>
          <input v-model="item.caption" class="field photo-caption" maxlength="240" placeholder="照片说明"
            :aria-label="`第 ${index + 1} 张照片说明`" />
          <p v-if="item.error" class="status-error" role="alert">{{ item.error }}</p>
          <button v-if="item.state === 'failed'" class="btn btn-quiet photo-retry" type="button" @click="retry(item)">
            <RotateCcw :size="15" aria-hidden="true" /> 重试上传
          </button>
        </div>
      </li>
    </ol>
  </fieldset>
</template>

<style scoped>
.photo-uploader { display: grid; gap: .65rem; min-width: 0; border: 1px solid var(--line); border-radius: .75rem; padding: .7rem; }
.photo-uploader legend { padding: 0 .25rem; font-size: .86rem; font-weight: 650; }
.photo-uploader-toolbar, .photo-link-form, .photo-item-tools { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; }
.photo-uploader-toolbar { justify-content: space-between; }
.photo-uploader-toolbar .muted, .photo-transfer-count, .photo-link { font-size: .8rem; }
.photo-link summary { color: var(--muted); cursor: pointer; }
.photo-link-form { margin-top: .4rem; }
.photo-link-form .field { flex: 1 1 9rem; min-width: 0; }
.photo-list { display: grid; gap: .5rem; list-style: none; margin: 0; padding: 0; }
.photo-item { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 3fr); align-items: start; min-width: 0; gap: .55rem; padding: .4rem; border: 1px solid var(--line); border-radius: .65rem; }
.photo-item.is-target { border-color: var(--accent); outline: 1px solid var(--accent); }
.photo-preview { position: relative; overflow: hidden; aspect-ratio: 4 / 3; border-radius: .4rem; background: var(--surface-alt); }
.photo-preview img, .photo-placeholder, .photo-skeleton { display: block; width: 100%; height: 100%; object-fit: cover; }
.photo-placeholder { display: grid; place-items: center; padding: .3rem; font-size: .74rem; }
.photo-skeleton { background: var(--line); animation: photo-pulse 1.1s ease-in-out infinite alternate; }
.photo-stage { position: absolute; inset-inline: 0; bottom: 0; display: grid; gap: .18rem; padding: .28rem; background: rgb(0 0 0 / 64%); color: white; font-size: .68rem; }
.photo-stage progress { width: 100%; height: .28rem; }
.photo-item-fields { display: grid; min-width: 0; gap: .3rem; }
.photo-tool, .photo-grip { display: inline-grid; min-width: 1.75rem; min-height: 1.75rem; place-items: center; color: var(--muted); border-radius: .35rem; }
.photo-grip { touch-action: none; cursor: grab; }
.photo-tool:hover:not(:disabled) { background: var(--accent-soft); color: var(--accent); }
.photo-remove:hover:not(:disabled) { color: var(--danger); }
.photo-caption { min-width: 0; width: 100%; padding: .36rem; font-size: .82rem; }
.photo-item-fields .status-error { margin: 0; font-size: .75rem; overflow-wrap: anywhere; }
.photo-retry { justify-self: start; font-size: .76rem; }
@keyframes photo-pulse { to { opacity: .4; } }
@media (prefers-reduced-motion: reduce) { .photo-skeleton { animation: none; } }
</style>
