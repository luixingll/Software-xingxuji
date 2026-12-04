<script setup>
import { onMounted, ref } from 'vue'
import { localDate } from '../../lib/dates.js'
import { saveEssay } from '../../repository/essay.ts'
import { recordPhotoImages } from '../../lib/photoRecords.js'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import PhotoUploader from './PhotoUploader.vue'

const props=defineProps({row:Object})
const emit=defineEmits(['close','saved'])
const id=props.row?.id??crypto.randomUUID()
const content=ref(props.row?.content??'')
const day=ref(props.row?.record_date??localDate())
const calendar=ref(props.row?.calendar_date??null)
const tags=ref((props.row?.tags??[]).join('，'))
const photos=recordPhotoImages(props.row)
const dialog=ref()
const upload=ref()
const pending=ref(false)
const uploading=ref(false)
const error=ref('')
onMounted(()=>dialog.value.showModal())

async function close() {
  if(pending.value||uploading.value) return
  pending.value=true
  try { await upload.value.discard(); emit('close') }
  catch(cause) { error.value=cause.message }
  finally { pending.value=false }
}

async function submit() {
  if(pending.value||uploading.value) return
  pending.value=true
  error.value=''
  let staged=false
  try {
    const images=upload.value.beginSave()
    staged=true
    const row=await saveEssay({id,content:content.value,record_date:day.value,calendar_date:calendar.value,images,
      tags:tags.value.split(/[,，、\n]/),expectedUpdatedAt:props.row?.updated_at},{create:!props.row})
    upload.value.finishSave(true)
    emit('saved',row)
  } catch(cause) {
    if(staged) upload.value.finishSave(false)
    error.value=cause.message
  } finally { pending.value=false }
}
</script>

<template>
  <dialog ref="dialog" class="panel essay-editor" aria-labelledby="essay-editor-title" @cancel.prevent="close">
    <form class="grid gap-4" @submit.prevent="submit">
      <h2 id="essay-editor-title" class="font-bold">{{ row ? '编辑随笔' : '新增随笔' }}</h2>
      <label class="field">正文<textarea v-model="content" rows="8" maxlength="20000" required autofocus /></label>
      <DatePickerWithCalendar v-model="day" v-model:details="calendar" label="记录日期" required />
      <label class="field">标签<input v-model="tags" placeholder="用逗号分隔" /></label>
      <PhotoUploader ref="upload" kind="essay" :record-id="id" :images="photos" :limit="6" heading="随笔照片"
        :disabled="pending" @busy="uploading=$event" />
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <footer class="flex justify-end gap-2">
        <button type="button" class="btn btn-quiet min-h-11" :disabled="pending||uploading" @click="close">取消</button>
        <button type="submit" class="btn btn-primary min-h-11" :disabled="pending||uploading">{{ pending?'保存中…':'保存随笔' }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.essay-editor { color:var(--text); margin:auto; width:min(42rem,calc(100% - 1.5rem));
  max-height:calc(100dvh - 1.5rem - var(--sx-safe-top) - var(--sx-safe-bottom)); overflow:auto; padding:var(--record-card-padding); }
.essay-editor textarea { font-size:16px; line-height:1.8; }
.essay-editor::backdrop { background:rgb(25 20 33 / 52%); }
</style>
