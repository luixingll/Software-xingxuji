<script setup>
import { useFormDraft } from '../../lib/useFormDraft.js'
import { computed, onMounted, reactive, ref } from 'vue'
import { X } from 'lucide-vue-next'
import PhotoUploader from '../records/PhotoUploader.vue'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import { coverImages, wishCategories, wishPriorities } from '../../lib/wishlist.js'
import { saveWish, saveWishLog } from '../../repository/index.ts'

const props = defineProps({ mode: { type: String, required: true }, wish: Object, log: Object })
const emit = defineEmits(['close','saved'])
const isWish = props.mode === 'wish'
const id = (isWish ? props.wish?.id : props.log?.id) ?? crypto.randomUUID()
const label = isWish ? (props.wish ? '编辑愿望' : '新增愿望') : { progress: '记一笔', fulfill: '实现愿望', edit: '编辑记录' }[props.mode]
const photos = isWish ? coverImages(props.wish) : props.log?.image_urls ?? []
const draft = reactive({ title: props.wish?.title ?? '', category: props.wish?.category ?? '想做',
  time_type: props.wish?.time_type ?? 'someday', target_month: props.wish?.target_month ?? '',
  priority: props.wish?.priority ?? 'normal', description: props.wish?.description ?? '', content: props.log?.content ?? '' })
const dialog = ref(null)
const targetDate = ref(props.wish?.target_calendar?.solar_date ?? (draft.target_month ? draft.target_month + '-01' : ''))
const targetCalendar = ref(props.wish?.target_calendar ?? null)
const clearDraft = useFormDraft('wish:' + props.mode + ':' + (props.log?.id ?? props.wish?.id ?? 'new'), draft, {
  version: props.log?.updated_at ?? props.wish?.updated_at, extra: { targetDate, targetCalendar },
})
const uploader = ref(null)
const photosBusy = ref(false)
const working = ref(false)
const locked = computed(() => working.value || photosBusy.value)
const error = ref('')

onMounted(() => dialog.value.showModal())

async function close() {
  if (locked.value) return
  working.value = true
  try {
    await uploader.value.discard()
    emit('close')
  } catch {
    error.value = '暂时无法清理刚添加的照片，请重试。'
  } finally { working.value = false }
}

async function save() {
  if (locked.value) return
  working.value = true
  error.value = ''
  const uploads = uploader.value
  let staging = false
  try {
    const selection = uploads.beginSave()
    staging = true
    const row = isWish ? await saveWish(id, { ...draft, target_month: targetDate.value.slice(0,7),
      target_calendar: targetCalendar.value, expectedUpdatedAt: props.wish?.updated_at }, selection, !props.wish)
      : await saveWishLog({ id, wishId: props.wish.id, content: draft.content, photos: selection, mode: props.mode, expectedUpdatedAt: props.log?.updated_at })
    uploads.finishSave(true)
    clearDraft()
    emit('saved', row)
  } catch (cause) {
    if (staging) uploads.finishSave(false)
    error.value = cause.message || '暂时无法保存，请稍后重试。'
  } finally { working.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="panel wish-dialog" aria-labelledby="wish-form-heading" @cancel.prevent="close">
    <form class="grid gap-3" @submit.prevent="save">
      <header class="wish-dialog-heading">
        <h2 id="wish-form-heading">{{ label }}</h2>
        <button type="button" class="btn btn-quiet wish-touch" aria-label="关闭表单" :disabled="locked" @click="close"><X :size="17" /></button>
      </header>
      <template v-if="isWish">
        <label class="field">标题<input v-model="draft.title" type="text" maxlength="160" required autofocus /></label>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label class="field">分类<select v-model="draft.category" class="field">
            <option v-for="category in wishCategories" :key="category">{{ category }}</option>
          </select></label>
          <label class="field">优先级<select v-model="draft.priority" class="field">
            <option v-for="(name,key) in wishPriorities" :key="key" :value="key">{{ name }}</option>
          </select></label>
        </div>
        <fieldset class="min-w-0">
          <legend class="wish-legend">期望时间</legend>
          <div class="flex flex-wrap gap-1">
            <label class="wish-radio wish-touch"><input v-model="draft.time_type" type="radio" value="someday" /> 暂不确定</label>
            <label class="wish-radio wish-touch"><input v-model="draft.time_type" type="radio" value="dated" /> 选一个月份</label>
          </div>
          <label v-if="draft.time_type === 'dated'" class="field">期望月份（选填）
            <DatePickerWithCalendar v-model="targetDate" v-model:details="targetCalendar" label="目标月份" month-only />
          </label>
        </fieldset>
        <label class="field">备注<textarea v-model="draft.description" class="field" rows="3" maxlength="6000"></textarea></label>
      </template>
      <template v-else>
        <p class="wish-log-context muted">{{ wish.title }}</p>
        <label class="field">{{ mode === 'fulfill' ? '实现感受（选填）' : '感受' }}
          <textarea v-model="draft.content" class="field" rows="4" maxlength="6000" autofocus></textarea>
        </label>
        <p v-if="mode === 'fulfill'" class="muted">感受与照片可以留空。</p>
      </template>
      <PhotoUploader ref="uploader" :kind="isWish ? 'wish-cover' : 'wish-log'" :record-id="id" :images="photos"
        :limit="isWish ? 1 : 6" :disabled="working" @busy="photosBusy = $event" />
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <footer class="flex flex-wrap justify-end gap-2">
        <button type="button" class="btn btn-quiet wish-touch" :disabled="locked" @click="close">取消</button>
        <button type="submit" class="btn btn-primary wish-touch" :disabled="locked">
          {{ working ? '正在保存…' : mode === 'fulfill' ? '确认实现' : '保存' }}
        </button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.wish-log-context { margin: 0; overflow-wrap: anywhere; }
.wish-radio { display: flex; align-items: center; padding: .25rem .55rem; gap: .4rem; }
.wish-legend { font-weight: 650; font-size: .85rem; }
</style>
