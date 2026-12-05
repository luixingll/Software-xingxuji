<script setup>
import { computed, reactive, ref } from 'vue'
import { ContactRound } from 'lucide-vue-next'
import EditSheet from '../EditSheet.vue'
import { contactRelations, saveContact } from '../../repository/contactDirectory.ts'
import { recordPhotoImages } from '../../lib/photoRecords.js'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import PhotoUploader from './PhotoUploader.vue'
import { useFormDraft } from '../../lib/useFormDraft.js'
import { appStore } from '../../stores/appStore.js'
import { localContactDetails } from '../../lib/localRecordDetails.js'

const props = defineProps({ contact:{type:Object,default:null} })
const emit = defineEmits(['close','saved'])
const row = props.contact
const id = row?.id ?? crypto.randomUUID()
const initial = recordPhotoImages(row)
const draft = reactive({ name:row?.name??'',nickname:row?.nickname??'',relation:row?.relation??'friend',
  birthday:row?.birthday??'',birthday_calendar:row?.birthday_calendar??null,birthday_sync:row?.birthday_sync??false,
  phone:row?.phone??'',address:row?.address??'',note:row?.note??'',is_archived:row?.is_archived??false,
  local_details:localContactDetails(row?.local_details) })
const tags = ref((row?.tags??[]).join('，'))
const clearDraft = useFormDraft('contact:'+(row?.id ?? 'new'),draft,{version:row?.updated_at,extra:{tags}})
const avatar = ref()
const busy = ref(false)
const uploading = ref(false)
const error = ref('')
const blocked = computed(()=>busy.value||uploading.value)

async function close() {
  if (blocked.value) return
  busy.value = true
  try { await avatar.value.discard(); emit('close') }
  catch (cause) { error.value=cause.message }
  finally { busy.value=false }
}
async function save() {
  if (blocked.value) return
  busy.value=true
  error.value=''
  let staged=false
  try {
    const images=avatar.value.beginSave()
    staged=true
    const saved=await saveContact({...draft,id,images,local_details:localContactDetails(draft.local_details),
      tags:tags.value.split(/[,，、\n]/)},row?.updated_at)
    avatar.value.finishSave(true)
    clearDraft()
    emit('saved',saved)
  } catch (cause) {
    if (staged) avatar.value.finishSave(false)
    error.value=cause.message
  } finally { busy.value=false }
}
</script>

<template>
  <EditSheet :title="contact ? '编辑好友' : '添加好友'" caption="好友录" :icon="ContactRound" :locked="blocked" @close="close" @submit="save">
      <div class="edit-sheet-section edit-sheet-grid">
        <label class="grid gap-1 edit-sheet-wide">姓名<input v-model="draft.name" class="field min-h-11" maxlength="40" required /></label>
        <label class="grid gap-1">别名<input v-model="draft.nickname" class="field min-h-11" maxlength="40" /></label>
        <label v-if="appStore.localArchive" class="grid gap-1">认识于<input v-model="draft.local_details.metOn" class="field" type="date" /></label>
        <fieldset class="edit-sheet-wide">
          <legend>关系</legend>
          <div class="edit-choice-row">
            <button v-for="(label,key) in contactRelations" :key="key" type="button" class="edit-choice"
              :aria-pressed="draft.relation===key" @click="draft.relation=key">{{ label }}</button>
          </div>
        </fieldset>
        <label class="grid gap-1">联系方式<input v-model="draft.phone" class="field min-h-11" type="tel" maxlength="80" /></label>
        <label class="grid gap-1">地址<input v-model="draft.address" class="field min-h-11" maxlength="200" /></label>
      </div>
      <details v-if="appStore.localArchive" class="edit-extra">
        <summary>更多信息</summary>
        <div class="edit-sheet-grid">
          <label class="field edit-sheet-wide">社交账号<input v-model="draft.local_details.socialHandle" placeholder="微信、微博或小红书" maxlength="160" /></label>
          <label class="field">认识方式<input v-model="draft.local_details.howMet" maxlength="120" /></label>
          <label class="field">亲密度（1–5）<input v-model.number="draft.local_details.closeness" type="number" min="1" max="5" /></label>
          <label class="inline-flex gap-2 items-center edit-sheet-wide"><input v-model="draft.local_details.keepInTouch" type="checkbox" /> 常联系</label>
        </div>
      </details>
      <div class="edit-sheet-section">
        <DatePickerWithCalendar v-model="draft.birthday" v-model:details="draft.birthday_calendar" label="生日（选填）" yearly month-day />
      <label v-if="draft.birthday" class="flex gap-2 items-center min-h-11">
        <input v-model="draft.birthday_sync" type="checkbox" /> 同步到重要日
      </label>
      <label class="grid gap-1">标签<input v-model="tags" class="field min-h-11" placeholder="用逗号分隔" /></label>
      <label class="grid gap-1">备注<textarea v-model="draft.note" class="field" rows="3" maxlength="3000" /></label>
      </div>
      <PhotoUploader ref="avatar" kind="contact" :record-id="id" :images="initial" :limit="1" heading="好友头像" @busy="uploading=$event" />
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <template #actions>
        <button type="submit" class="btn btn-primary" :disabled="blocked">{{ busy ? '保存中…' : '保存' }}</button>
      </template>
  </EditSheet>
</template>

