<script setup>
import { appStore } from '../../stores/appStore.js'
import { reportRecordSave, saveScope } from '../../lib/recordSaveStatus.js'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Camera as CameraIcon, GripVertical, ImagePlus, RotateCcw, Trash2 } from 'lucide-vue-next'
import { prepareRecordPhoto } from '../../lib/photos.js'
import { imageKitReceipt, imageKitSettings, imageKitUploadWarning, prepareImageKitPhoto, queueWebPhotoAttachments } from '../../lib/imageKitPhotos.js'
import { imageKitPhotoId } from '../../lib/imageKitIdentity.js'
import { imageKitRemoval, rememberImageKitRemovals } from '../../lib/imageKitPhotoRecovery.js'
import { discardRecordPhotos, normalizePhotoImages, releasePhotoImages, resolvePhotoImages, uploadRecordPhoto } from '../../repository/index.ts'
import CenteredDialog from '../CenteredDialog.vue'

const props = defineProps({
  images: { type: Array, default: () => [] },
  kind: { type: String, required: true },
  recordId: { type: String, required: true },
  limit: { type: Number, required: true },
  heading: { type:String, default:'' },
  disabled: Boolean,
  preserveDraft: Boolean,
  artwork: Boolean,
  stagedPaths: { type: Array, default: () => [] },
})
const emit = defineEmits(['busy', 'change'])
const label = computed(() => props.heading || (({ movie: '观影照片', trip: '旅行照片', social: '情谊照片', 'wish-cover': '封面图', diary: '日记照片' })[props.kind] ?? '记录照片'))
const fileInput = ref(null)
const sourcePicker = ref(null)
const picking = ref(false)
const addError = ref('')
const grabbed = ref(null)
const dropTarget = ref(null)
const removalConfirmation = ref(null)
let sequence = 0
let running = false
let disposed = false
let committing = false
let manuallyEdited = false
let pendingCommit = []
let savingScope
let removed = []
let pendingRemovals = []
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
    imageKit: file ? imageKitSettings.value : null,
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
  window.addEventListener('xingxuji:imagekit-change',refreshQueuedPhotos)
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
      item.previewImageKit = Boolean(photo?.imageKit)
    }
  } catch {
    // Persisted selections can still be edited if a preview is temporarily unavailable.
  }
})

async function refreshQueuedPhotos() {
  for (const item of items.value.filter(item=>item.error === imageKitUploadWarning && item.photo?.path)) {
    const receipt = await imageKitReceipt(item.photo.path).catch(()=>null)
    if (receipt && !disposed) {
      item.photo = { ...item.photo,...receipt }
      item.error = ''
    }
  }
}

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
  window.removeEventListener('xingxuji:imagekit-change',refreshQueuedPhotos)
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
          item.blob = item.imageKit ? await prepareImageKitPhoto(item.file,item.imageKit) : await prepareRecordPhoto(item.file)
          if (disposed) break
          item.localPreview = URL.createObjectURL(item.blob)
          item.preview = item.localPreview
        }
        item.state = 'uploading'
        const { queued, ...photo } = await uploadRecordPhoto(props.kind, props.recordId, item.blob, progress => {
          item.progress = Number.isFinite(progress) && progress > 0 && progress < 100 ? progress : null
        },item.imageKit, notice => { item.error = notice })
        item.photo = photo
        item.error = queued ? imageKitUploadWarning : ''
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
  manuallyEdited = true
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
      try { await queueNativeImage(image) }
      catch { failed = true }
    }
    if (failed) addError.value = '部分照片无法读取，请重新选择。'
  } catch (cause) {
    if (!/cancel/i.test(cause?.code || cause?.message || '')) addError.value = '暂时无法打开相册，请重试。'
  } finally { picking.value = false }
}

function addImages() {
  if (imageKitSettings.value && appStore.platform.native) sourcePicker.value.showModal()
  else void selectImages()
}

function selectSource(take = false) {
  sourcePicker.value.close()
  void (take ? takePhoto() : selectImages())
}

async function queueNativeImage(image) {
  if (!image.webPath) throw new Error('无法读取照片。')
  const response = await fetch(image.webPath)
  if (!response.ok) throw new Error('无法读取照片。')
  const blob = await response.blob()
  queueFiles([new File([blob],'照片',{ type:blob.type.startsWith('image/') ? blob.type : 'image/jpeg' })])
}

async function takePhoto() {
  if (picking.value || props.disabled || items.value.length >= props.limit) return
  addError.value = ''
  picking.value = true
  try {
    const { Camera } = await import('@capacitor/camera')
    await queueNativeImage(await Camera.takePhoto({ quality:100,saveToGallery:false }))
  } catch (error) {
    if (!/cancel/i.test(error?.code || error?.message || '')) addError.value = '无法拍照，请检查相机权限。'
  } finally { picking.value = false }
}

function retry(item) {
  item.state = 'queued'
  item.progress = null
  item.error = ''
  void processQueue()
}

async function remove(item) {
  manuallyEdited = true
  if (!item.staged) {
    let photo = { ...item.photo,caption:item.caption }
    if (!photo.fileId && imageKitPhotoId(photo.path)) {
      const receipt = await imageKitReceipt(photo.path).catch(()=>null)
      if (receipt) photo = { ...photo,...receipt }
    }
    const entry = imageKitRemoval(props.kind,props.recordId,photo,props.artwork)
    if (entry) {
      if (items.value.includes(item)) removalConfirmation.value = {item,entry}
      return
    }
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

function confirmRemoval() {
  const confirmation = removalConfirmation.value
  if (!confirmation) return
  removed.push(confirmation.entry)
  forget(confirmation.item)
  removalConfirmation.value = null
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
  savingScope = saveScope()
  pendingRemovals = removed.slice()
  if (appStore.localArchive) return selection.value
  pendingCommit = selection.value.filter(photo=>imageKitPhotoId(photo.path) && !photo.fileId)
  return selection.value.filter(photo=>!pendingCommit.includes(photo))
}

function finishSave(success) {
  committing = false
  if (success && savingScope === saveScope()) {
    const attachments = pendingCommit.length
      ? queueWebPhotoAttachments(props.kind,props.recordId,pendingCommit,props.artwork).then(() => true, () => false)
      : Promise.resolve(true)
    reportRecordSave(savingScope,props.kind,props.recordId,selection.value,attachments)
  }
  pendingCommit = []
  if (success && pendingRemovals.length) {
    void rememberImageKitRemovals(pendingRemovals).catch(()=>{})
    removed = removed.filter(entry=>!pendingRemovals.includes(entry))
  }
  pendingRemovals = []
  if (success) for (const item of items.value) item.staged = false
  if (disposed && !success && !props.preserveDraft) cleanupInBackground()
}

function canFillArtwork() {
  return props.artwork && !manuallyEdited && !items.value.length && !props.disabled && !disposed
}

async function fillArtwork(blob) {
  if (!canFillArtwork()) return false
  const item=createItem()
  item.blob=blob
  item.localPreview=URL.createObjectURL(blob)
  item.preview=item.localPreview
  item.imageKit=imageKitSettings.value
  items.value.push(item)
  await processQueue()
  return items.value.find(row=>row.key===item.key)?.state==='ready'
}

defineExpose({ beginSave, finishSave, discard, canFillArtwork, fillArtwork })
</script>

<template>
  <fieldset class="photo-uploader" :disabled="disabled">
    <legend>{{ label }}</legend>
    <div class="photo-uploader-toolbar">
      <input ref="fileInput" class="sr-only" type="file" :accept="imageKitSettings ? 'image/jpeg,image/png,image/webp' : 'image/*'"
        :multiple="limit > 1" tabindex="-1"
        :aria-label="`选择${label}`" @change="chooseFiles" />
      <button type="button" class="photo-add" :disabled="picking || items.length >= limit" @click="addImages">
        <ImagePlus :size="20" aria-hidden="true" /> 添加照片
      </button>
      <span class="muted tabular-nums">{{ items.length }} / {{ limit }} 张</span>
    </div>
    <dialog v-if="imageKitSettings && appStore.platform.native" ref="sourcePicker" class="star-sheet" aria-label="添加照片">
      <span class="sheet-handle"></span>
      <header class="sheet-heading"><h2>添加照片</h2><button class="text-button" type="button" @click="sourcePicker.close()">关闭</button></header>
      <button class="action-row" type="button" @click="selectSource()"><ImagePlus :size="18" aria-hidden="true" /> 选择照片</button>
      <button class="action-row" type="button" @click="selectSource(true)"><CameraIcon :size="18" aria-hidden="true" /> 拍照</button>
    </dialog>

    <p v-if="addError" class="status-error" role="alert">{{ addError }}</p>
    <p v-if="transfers.length && uploadsDone !== transfers.length" class="muted photo-transfer-count" role="status">
      已上传 {{ uploadsDone }} / {{ transfers.length }} 张
    </p>

    <ol v-if="items.length" class="photo-list">
      <li v-for="(item, index) in items" :key="item.key" class="photo-item" :data-photo-key="item.key"
        :class="{ 'is-target': dropTarget === item.key && grabbed !== item.key }"
        @dragover.prevent="grabbed !== null && (dropTarget = item.key)" @drop.prevent="drop(item.key)">
        <div class="photo-preview" :class="{ 'photo-artwork': artwork || kind === 'wish-cover','photo-artwork-tall':kind === 'wish-cover' }">
          <div v-if="runningStates.has(item.state)" class="photo-skeleton" aria-hidden="true"></div>
          <img v-else-if="item.preview && (appStore.platform.web || item.previewManaged || item.preview.startsWith('blob:'))"
            :src="item.preview" alt="" loading="lazy" :referrerpolicy="item.previewImageKit ? 'origin' : 'no-referrer'"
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
    <Teleport to="body">
      <CenteredDialog v-if="removalConfirmation" title="删除这张照片？" @close="removalConfirmation = null">
        <p class="muted">记录保存后，该图片 7 天后从云端删除，期间可在设置的图片存储中撤销。</p>
        <div class="centered-dialog-actions">
          <button type="button" class="btn btn-quiet" @click="removalConfirmation = null">取消</button>
          <button type="button" class="btn btn-primary" @click="confirmRemoval">删除照片</button>
        </div>
      </CenteredDialog>
    </Teleport>
  </fieldset>
</template>

<style scoped>
.photo-uploader { display:grid; gap:10px; min-width:0; border:1px solid var(--line); border-radius:16px; padding:12px; background:var(--surface); }
.photo-uploader legend { padding: 0 .25rem; font-size: .86rem; font-weight: 650; }
.photo-uploader-toolbar, .photo-item-tools { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; }
.photo-uploader-toolbar { justify-content: space-between; }
.photo-uploader-toolbar .muted, .photo-transfer-count { font-size: .8rem; }
.photo-add { min-height:50px; min-width:120px; display:flex; justify-content:center; align-items:center; gap:7px;
  padding:7px 12px; border:1px dashed var(--accent); border-radius:12px; color:var(--accent); background:var(--accent-soft); font-weight:620; }
.photo-add:hover:not(:disabled) { border-style:solid; }
.photo-list { display: grid; gap: .5rem; list-style: none; margin: 0; padding: 0; }
.photo-item { display:grid; grid-template-columns:clamp(60px,22%,92px) minmax(0,1fr); align-items:start; min-width:0;
  gap:10px; padding:8px; border:1px solid var(--line); border-radius:12px; background:var(--surface-alt); }
.photo-item.is-target { border-color: var(--accent); outline: 1px solid var(--accent); }
.photo-preview { position: relative; overflow: hidden; aspect-ratio: 4 / 3; border-radius: .4rem; background: var(--surface-alt); }
.photo-artwork { aspect-ratio: 3 / 4; max-width: 12rem; }
.photo-artwork-tall { aspect-ratio: 2 / 3; }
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
