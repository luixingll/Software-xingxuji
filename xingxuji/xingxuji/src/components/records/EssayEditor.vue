<script setup>
import CategoryRow from '../records/CategoryRow.vue'
import {categoryFor} from '../../lib/categories.js'

import { computed, reactive, ref, toRefs } from 'vue'
import { Feather } from 'lucide-vue-next'
import EditSheet from '../EditSheet.vue'
import { useFormDraft } from '../../lib/useFormDraft.js'
import { essayTitle } from '../../lib/essay.js'
import { localDate } from '../../lib/dates.js'
import { saveEssay } from '../../repository/essay.ts'
import { recordPhotoImages } from '../../lib/photoRecords.js'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import PhotoUploader from './PhotoUploader.vue'
import JournalToolbar from '../JournalToolbar.vue'

const props=defineProps({row:Object})
const emit=defineEmits(['close','saved'])
const id=props.row?.id??crypto.randomUUID()
const initialContent=props.row?.content??''
const fields=reactive({ category_id:categoryFor('essay',props.row), content:initialContent, title:props.row?.title !== essayTitle(initialContent) ? props.row?.title ?? '' : '',
  day:props.row?.record_date??localDate(), calendar:props.row?.calendar_date??null, tags:(props.row?.tags??[]).join('，') })
const { content, title, day, calendar, tags }=toRefs(fields)
const writing=ref(null)
const count=computed(()=>Array.from(content.value).length)
const clearDraft=useFormDraft('essay:'+(props.row?.id??'new'),fields,{version:props.row?.updated_at})
const photos=recordPhotoImages(props.row)
const upload=ref()
const pending=ref(false)
const uploading=ref(false)
const error=ref('')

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
    const row=await saveEssay({id,category_id:fields.category_id,title:title.value,content:content.value,record_date:day.value,calendar_date:calendar.value,images,
      tags:tags.value.split(/[,，、\n]/),expectedUpdatedAt:props.row?.updated_at},{create:!props.row})
    upload.value.finishSave(true)
    clearDraft()
    emit('saved',row)
  } catch(cause) {
    if(staged) upload.value.finishSave(false)
    error.value=cause.message
  } finally { pending.value=false }
}
</script>

<template>
  <EditSheet :title="row ? '编辑随笔' : '新增随笔'" :icon="Feather" :locked="pending||uploading" @close="close" @submit="submit">
    <CategoryRow module="essay" v-model="fields.category_id" />
      <details class="edit-extra" :open="Boolean(title) || undefined">
        <summary>标题（选填）</summary>
        <label class="field mb-3">标题<input v-model="title" maxlength="36" placeholder="留空则取正文首句" /></label>
      </details>
      <div class="edit-sheet-section">
        <JournalToolbar :input="writing" :disabled="pending" />
        <label class="field essay-writing">正文<textarea ref="writing" v-model="content" rows="7" maxlength="20000" required placeholder="把此刻写下来…" /></label>
        <span class="muted tabular-nums text-right">{{ count }} 字</span>
      </div>
      <div class="edit-sheet-section">
        <DatePickerWithCalendar v-model="day" v-model:details="calendar" label="记录日期" required />

        <label class="field">标签<input v-model="tags" placeholder="用逗号分隔" /></label>
      </div>
      <PhotoUploader ref="upload" kind="essay" :record-id="id" :images="photos" :limit="9" heading="随笔照片"
        :disabled="pending" @busy="uploading=$event" />
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <template #actions>
        <button type="submit" class="btn btn-primary min-h-11" :disabled="pending||uploading">{{ pending?'保存中…':'保存随笔' }}</button>
      </template>
  </EditSheet>
</template>

<style scoped>
.essay-writing textarea { border:0; background:transparent; padding:4px 0; font:400 17px/1.85 var(--serif); }
</style>
