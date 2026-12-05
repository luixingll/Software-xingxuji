<script setup>
import { useFormDraft } from '../../lib/useFormDraft.js'
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { UsersRound, X } from 'lucide-vue-next'
import EditSheet from '../EditSheet.vue'
import { localDate } from '../../lib/dates.js'
import { saveSocialRecord } from '../../repository/index.ts'
import { listContacts, readContact, saveContact } from '../../repository/contactDirectory.ts'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import { cleanNames, socialCustomTypeLimit, socialFeelingLimit, socialPersonLimit, socialTypes } from '../../lib/socialRecords.js'
import { recordPhotoImages } from '../../lib/photoRecords.js'
import PhotoUploader from './PhotoUploader.vue'
import { appStore } from '../../stores/appStore.js'
import { localSocialDetails } from '../../lib/localRecordDetails.js'

const props = defineProps({ record: { type: Object, default: null } })
const emit = defineEmits(['close', 'saved'])
const calendarDate = ref(props.record?.calendar_date ?? null)
const original = props.record
const id = original?.id ?? crypto.randomUUID()
const initialImages = recordPhotoImages(props.record)
const draft = reactive({ title: props.record?.title ?? '', type: props.record?.type ?? 'meal', custom_type: props.record?.custom_type ?? '',
  people: [...(props.record?.people ?? [])], contact_ids:[...(props.record?.contact_ids ?? [])],
  record_date: props.record?.record_date ?? localDate(),
  location: props.record?.location ?? '', cost: props.record?.cost ?? '', feeling: props.record?.feeling ?? '',
  content: props.record?.content ?? '', tags: (props.record?.tags ?? []).join('，'),
  local_details:localSocialDetails(props.record?.local_details) })
const clearDraft = useFormDraft('social:' + (original?.id ?? 'new'), draft, {
  version: props.record?.updated_at, extra: { calendarDate },
})
const uploader = ref(null)
const photosBusy = ref(false)
const saving = ref(false)
const closing = ref(false)
const error = ref('')
const peopleError = ref('')
const person = ref('')
const peopleFocused = ref(false)
const suggestions = ref([])
const names = reactive({})
const adding = ref(false)
let request = 0
let searchTimer

onMounted(async () => {
  try {
    const selected=await Promise.all(draft.contact_ids.map(readContact))
    for (const row of selected.filter(Boolean)) names[row.id]=row.name
  } catch (cause) { peopleError.value=cause.message }
})
onBeforeUnmount(() => { request++; clearTimeout(searchTimer) })

function findPeople() {
  const version = ++request
  clearTimeout(searchTimer)
  suggestions.value = []
  searchTimer = setTimeout(async () => {
    try {
      const results = await listContacts({search:person.value})
      if (version === request) suggestions.value = results.rows
    } catch (cause) {
      if (version === request) peopleError.value = cause.message || '好友暂时无法加载。'
    }
  }, 300)
}
watch(person, findPeople)

function selectContact(row) {
  peopleError.value=''
  try {
    draft.people=cleanNames([...draft.people,row.name])
    names[row.id]=row.name
    if (!draft.contact_ids.includes(row.id)) draft.contact_ids.push(row.id)
    person.value=''
  } catch (cause) { peopleError.value=cause.message }
}

function removePerson(name) {
  draft.people=draft.people.filter(item=>item!==name)
  draft.contact_ids=draft.contact_ids.filter(id=>names[id]!==name)
}

async function createContact() {
  const name=person.value.trim()
  if (!name || adding.value) return
  adding.value=true
  peopleError.value=''
  try { selectContact(await saveContact({name})) }
  catch (cause) { peopleError.value=cause.message }
  finally { adding.value=false }
}

function addPerson(value) {
  peopleError.value = ''
  try {
    draft.people = cleanNames([...draft.people, ...value.split(/[,，、\n]/)])
    person.value = ''
  } catch (cause) { peopleError.value = cause.message }
}

async function close() {
  if (saving.value || closing.value || photosBusy.value || adding.value) return
  closing.value = true
  try { await uploader.value.discard(); emit('close') }
  catch (cause) { error.value = cause.message || '照片暂时无法清理，请重试。' }
  finally { closing.value = false }
}

async function save() {
  if (saving.value || closing.value || photosBusy.value || adding.value) return
  error.value = ''
  let staged = false
  const photos = uploader.value
  saving.value = true
  try {
    const people = cleanNames([...draft.people, ...person.value.split(/[,，、\n]/)])
    const images = photos.beginSave()
    staged = true
    const firstName = people[0] ?? names[draft.contact_ids[0]]
    const title = draft.title.trim() || (firstName ? `和${firstName}相聚` : draft.type==='other' ? draft.custom_type.trim() || '一次相聚' : '一次'+socialTypes[draft.type])
    const record = await saveSocialRecord({ ...draft, title,local_details:localSocialDetails(draft.local_details), calendar_date: calendarDate.value, id, people, images, expectedUpdatedAt: original?.updated_at,
      tags: draft.tags.split(/[,，、\n]/) }, !original)
    photos.finishSave(true)
    staged = false
    clearDraft()
    emit('saved', record)
  } catch (cause) {
    if (staged) photos.finishSave(false)
    error.value = cause.message
  } finally { saving.value = false }
}
</script>

<template>
  <EditSheet :title="record ? '编辑情谊记录' : '添加情谊记录'" caption="人间留味" :icon="UsersRound"
    :locked="saving || closing || photosBusy || adding" @close="close" @submit="save">
      <div class="edit-sheet-section">
        <label class="grid gap-1">标题<input v-model="draft.title" class="field" maxlength="160" placeholder="留空时根据参与人生成" /></label>
        <fieldset class="min-w-0">
          <legend>类型</legend>
          <div class="edit-choice-row">
            <button v-for="(label,value) in socialTypes" :key="value" type="button" class="edit-choice"
              :aria-pressed="draft.type===value && (value!=='other' || draft.custom_type!=='视频通话')"
              @click="draft.type=value; if(value==='other' && draft.custom_type==='视频通话') draft.custom_type=''">{{ label }}</button>
            <button type="button" class="edit-choice" :aria-pressed="draft.type==='other' && draft.custom_type==='视频通话'"
              @click="draft.type='other'; draft.custom_type='视频通话'">视频</button>
          </div>
        </fieldset>
        <label v-if="draft.type === 'other'" class="grid gap-1">自定义类型（选填）
          <input v-model="draft.custom_type" class="field" :maxlength="socialCustomTypeLimit" placeholder="如：探望、婚礼、送别" />
        </label>
        <DatePickerWithCalendar v-model="draft.record_date" v-model:details="calendarDate" label="日期" required />
      </div>
      <fieldset class="edit-sheet-section" @focusin="peopleFocused = true" @focusout="peopleFocused = $event.currentTarget.contains($event.relatedTarget)">
        <legend>参与人</legend>
        <ul v-if="draft.people.length" class="flex gap-1 flex-wrap" aria-label="已选参与人">
          <li v-for="name in draft.people" :key="name">
            <button class="btn btn-quiet social-touch" type="button" :aria-label="`移除参与人 ${name}`" @click="removePerson(name)">{{ name }} <X :size="14" /></button>
          </li>
          <li v-for="id in draft.contact_ids.filter(id=>names[id]&&!draft.people.includes(names[id]))" :key="id">
            <button class="btn btn-quiet social-touch" type="button" :aria-label="`解除好友关联 ${names[id]}`"
              @click="draft.contact_ids=draft.contact_ids.filter(value=>value!==id)">{{ names[id] }} <X :size="14" /></button>
          </li>
        </ul>
        <div class="flex flex-wrap gap-2">
          <input v-model="person" class="field grow social-name-input" :maxlength="socialPersonLimit" autocomplete="off" aria-label="参与人姓名"
            placeholder="搜索好友或输入姓名" @focus="findPeople" @keydown.enter.prevent="addPerson(person)" />
          <button class="btn btn-quiet social-touch" type="button" :disabled="!person.trim() || adding" @click="addPerson(person)">手动添加</button>
          <button class="btn btn-quiet social-touch" type="button" :disabled="!person.trim() || adding" @click="createContact">+ 新建好友</button>
        </div>
        <ul v-if="peopleFocused && suggestions.length" class="social-suggestions flex flex-wrap gap-1" aria-label="好友录搜索结果">
          <li v-for="row in suggestions" :key="row.id">
            <button class="btn btn-quiet social-touch" type="button" :disabled="draft.contact_ids.includes(row.id)"
              @click="selectContact(row)">{{ row.name }}{{ row.nickname ? ` · ${row.nickname}` : '' }}</button>
          </li>
        </ul>
        <p v-if="peopleError" class="status-error" role="alert">{{ peopleError }}</p>
      </fieldset>
      <div class="edit-sheet-section edit-sheet-grid">
        <label class="grid gap-1">地点<input v-model="draft.location" class="field" maxlength="160" /></label>
        <label class="grid gap-1">花费（选填）<input v-model="draft.cost" class="field tabular-nums" type="number" min="0" max="999999999999.99" step="0.01" inputmode="decimal" /></label>
        <label class="grid gap-1 edit-sheet-wide">感受<input v-model="draft.feeling" class="field" :maxlength="socialFeelingLimit" placeholder="最多 40 字" /></label>
        <label class="grid gap-1 edit-sheet-wide">记录内容<textarea v-model="draft.content" class="field" rows="4" maxlength="12000"></textarea></label>
        <template v-if="appStore.localArchive">
          <label class="grid gap-1">心情标签<input v-model="draft.local_details.mood" class="field" maxlength="20" placeholder="例如：放松" /></label>
          <label class="grid gap-1">AA 分摊人数<input v-model.number="draft.local_details.shares" class="field" type="number" min="2" max="100" placeholder="选填" /></label>
          <label class="inline-flex gap-2 items-center edit-sheet-wide"><input v-model="draft.local_details.meetAgain" type="checkbox" /> 值得再约</label>
        </template>
        <label class="grid gap-1 edit-sheet-wide">标签<input v-model="draft.tags" class="field" maxlength="240" placeholder="用逗号或顿号分隔" /></label>
      </div>
      <PhotoUploader ref="uploader" kind="social" :record-id="id" :images="initialImages" :limit="9" :disabled="saving || closing" @busy="photosBusy = $event" />
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <template #actions>
        <button class="btn btn-primary" type="submit" :disabled="saving || closing || photosBusy || adding">{{ saving ? '正在保存…' : '保存记录' }}</button>
      </template>
  </EditSheet>
</template>

<style scoped>
.field { width: 100%; min-width: 0; min-height: 44px; }
.social-name-input { width: auto; flex: 1 1 10rem; }
.social-touch { min-width: 44px; min-height: 44px; overflow-wrap: anywhere; }
.social-suggestions { padding: .2rem; border-radius: .6rem; background: var(--surface-alt); }
</style>
