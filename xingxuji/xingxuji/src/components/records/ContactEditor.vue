<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { contactRelations, saveContact } from '../../repository/contactDirectory.ts'
import { recordPhotoImages } from '../../lib/photoRecords.js'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import PhotoUploader from './PhotoUploader.vue'

const props = defineProps({ contact:{type:Object,default:null} })
const emit = defineEmits(['close','saved'])
const row = props.contact
const id = row?.id ?? crypto.randomUUID()
const initial = recordPhotoImages(row)
const draft = reactive({ name:row?.name??'',nickname:row?.nickname??'',relation:row?.relation??'friend',
  birthday:row?.birthday??'',birthday_calendar:row?.birthday_calendar??null,birthday_sync:row?.birthday_sync??false,
  phone:row?.phone??'',address:row?.address??'',note:row?.note??'',is_archived:row?.is_archived??false })
const tags = ref((row?.tags??[]).join('，'))
const dialog = ref()
const avatar = ref()
const busy = ref(false)
const uploading = ref(false)
const error = ref('')
const blocked = computed(()=>busy.value||uploading.value)

onMounted(()=>dialog.value.showModal())
onBeforeUnmount(()=>dialog.value?.close())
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
    const saved=await saveContact({...draft,id,images,tags:tags.value.split(/[,，、\n]/)},row?.updated_at)
    avatar.value.finishSave(true)
    emit('saved',saved)
  } catch (cause) {
    if (staged) avatar.value.finishSave(false)
    error.value=cause.message
  } finally { busy.value=false }
}
</script>

<template>
  <dialog ref="dialog" class="panel directory-editor" aria-labelledby="contact-editor-title" @cancel.prevent="close">
    <form class="grid gap-3" @submit.prevent="save">
      <header class="flex justify-between gap-2 items-center">
        <h2 id="contact-editor-title" class="font-bold">{{ contact ? '编辑好友' : '添加好友' }}</h2>
        <button type="button" class="btn btn-quiet min-h-11" :disabled="blocked" @click="close">关闭</button>
      </header>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="grid gap-1">姓名<input v-model="draft.name" class="field min-h-11" maxlength="40" required autofocus /></label>
        <label class="grid gap-1">别名<input v-model="draft.nickname" class="field min-h-11" maxlength="40" /></label>
        <label class="grid gap-1">关系<select v-model="draft.relation" class="field min-h-11"><option v-for="(label,key) in contactRelations" :key="key" :value="key">{{ label }}</option></select></label>
        <label class="grid gap-1">联系方式<input v-model="draft.phone" class="field min-h-11" type="tel" maxlength="80" /></label>
      </div>
      <label class="grid gap-1">地址<input v-model="draft.address" class="field min-h-11" maxlength="200" /></label>
      <DatePickerWithCalendar v-model="draft.birthday" v-model:details="draft.birthday_calendar" label="生日（选填）" yearly month-day />
      <label v-if="draft.birthday" class="flex gap-2 items-center min-h-11">
        <input v-model="draft.birthday_sync" type="checkbox" /> 同步到重要日
      </label>
      <label class="grid gap-1">标签<input v-model="tags" class="field min-h-11" placeholder="用逗号分隔" /></label>
      <label class="grid gap-1">备注<textarea v-model="draft.note" class="field" rows="3" maxlength="3000" /></label>
      <PhotoUploader ref="avatar" kind="contact" :record-id="id" :images="initial" :limit="1" heading="好友头像" @busy="uploading=$event" />
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <button type="submit" class="btn btn-primary min-h-11 justify-self-end" :disabled="blocked">{{ busy ? '保存中…' : '保存' }}</button>
    </form>
  </dialog>
</template>

<style scoped>
.directory-editor { color:var(--text); width:min(40rem,calc(100% - 1.5rem)); max-height:calc(100dvh - 1.5rem); margin:auto; padding:1rem; overflow:auto; }
.directory-editor::backdrop { background:rgb(25 20 33 / 52%); }
</style>
