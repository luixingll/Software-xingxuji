<script setup>
import MetadataLookup from './MetadataLookup.vue'
import { collectMetadata, fillMetadata } from '../../lib/mediaMetadataFields.js'
import { metadataArtwork, submitMetadataSupplement } from '../../repository/mediaMetadata.js'
import CategoryRow from '../records/CategoryRow.vue'
import {categoryFor} from '../../lib/categories.js'

import { useFormDraft } from '../../lib/useFormDraft.js'
import { computed, onBeforeUnmount, watch, reactive, ref, useId } from 'vue'
import { ChevronDown, Star, StarHalf } from 'lucide-vue-next'
import EditSheet from '../EditSheet.vue'
import { saveEntry } from '../../repository/index.ts'
import { localDate, minutesToSeconds, toDisplayMinutes } from '../../lib/dates.js'
import { recordPhotoImages } from '../../repository/index.ts'
import PhotoUploader from './PhotoUploader.vue'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import { dateFields } from '../../utils/chinadate.js'
import { recordKinds } from './recordKinds.js'
import { photoHttpUrl } from '../../lib/photoRecords.js'
import { cleanExpenses, recordStatus, recordStatuses, sameArtwork, travelExpenseTypes, travelTotal } from '../../lib/wanxiang.js'
import { cleanMetadata, exerciseMinutes, metadataDraft, recordMetadata } from '../../lib/recordMetadata.js'

const props = defineProps({
  kind: { type: String, required: true },
  entry: { type: Object, default: null },
  initialStatus: { type:String, default:'' },
})
const emit = defineEmits(['close', 'saved'])
const item = computed(() => recordKinds[props.kind])
const titleId = useId()
const original = props.entry
const payload = original?.payload ?? {}
const expensePresets = Object.entries(travelExpenseTypes).filter(([key])=>key!=='fare')
const statusOptions = recordStatuses[props.kind]
const hasArtwork = ['book','movie'].includes(props.kind)
const galleryLimits = { book:9, exercise:6, movie:9, trip:12 }
const hasGallery = Object.hasOwn(galleryLimits,props.kind)
const photosEnabled = hasArtwork || hasGallery
const recordId = original?.id ?? (photosEnabled ? crypto.randomUUID() : null)
const storedPhotos = original && photosEnabled ? recordPhotoImages(original) : []
const legacyArtwork = hasArtwork && photoHttpUrl(props.kind === 'movie'
  ? original?.poster_url ?? payload.poster_url : original?.cover_url ?? payload.cover_url)
const managedArtwork = hasArtwork && storedPhotos.find(photo=>sameArtwork(photo,payload.artwork_file))
const initialArtwork = managedArtwork ? [managedArtwork] : legacyArtwork ? [{ url:legacyArtwork }] : []
const initialPhotos = storedPhotos.filter(photo=>!hasArtwork ||
  (!sameArtwork(photo,payload.artwork_file) && (photo.path || photo.url !== legacyArtwork)))
const initialStatus = recordStatus(props.kind,original?.status ?? props.initialStatus)
const textValue = (value) => typeof value === 'string' ? value : ''
const draft = reactive({ category_id:categoryFor(props.kind,original),
  title: original?.title ?? '',
  date: initialStatus==='wishlist' ? (payload.plan_date ?? '') : (original?.record_date ?? localDate()),
  end: original?.end_date ?? '',
  calendar: payload.calendar_date ?? null,
  endCalendar: payload.end_calendar_date ?? null,
  notes: original?.notes ?? '',
  tags: (original?.tags ?? []).join('、'),
  status: initialStatus,
  author: textValue(payload.author),
  translator: textValue(payload.translator),
  publisher: textValue(payload.publisher),
  progress: Number(payload.progress) || 0,
  rating: Number(payload.rating) || 0,
  durationMinutes: original?.duration_sec == null ? '' : toDisplayMinutes(original.duration_sec),
  distance: payload.distance ?? '',
  calories: payload.calories ?? '',
  director: textValue(payload.director),
  rewatch: payload.rewatch === true,
  actors: (Array.isArray(payload.actors) ? payload.actors : []).join('、'),
  companions: textValue(payload.companions),
  itinerary: textValue(payload.itinerary),
  expenses: (payload.expenses ?? []).map(row=>({category:row.category,name:row.name || travelExpenseTypes[row.category],amount:row.amount,note:textValue(row.note)})),
  packing: (payload.packing_list ?? []).map(row=>({name:row.name,checked:Boolean(row.checked)})),
  metadata: metadataDraft(props.kind, payload),
  lookupTouched: [...(Array.isArray(payload.metadata_touched)?payload.metadata_touched:[])],
  pagesRead: payload.pages_read ?? '',
  returnUnknown: Boolean(payload.return_unknown),
})
const clearDraft = useFormDraft('record:' + props.kind + ':' + (original?.id ?? 'new'), draft, { version: original?.updated_at })
const dialog = ref()
const titleInput = ref()
const photoUploader = ref()
const artworkUploader = ref()
const galleryBusy = ref(false)
const artworkBusy = ref(false)
const metadataBusy=ref(false)
const metadataMessage=ref('')
const supplement=ref(false)
const photosBusy = computed(()=>galleryBusy.value||artworkBusy.value||metadataBusy.value)
let applyingMetadata=false
let coverRequest
onBeforeUnmount(()=>coverRequest?.abort())

if(hasArtwork){
  const initial=collectMetadata(props.kind,draft)
  const recorded=new Set(Array.isArray(payload.metadata_auto_fields)?payload.metadata_auto_fields:[])
  for(const [key,value] of Object.entries(initial)){
    if((Array.isArray(value)?value.length:Boolean(value))&&!recorded.has(key)&&!draft.lookupTouched.includes(key)){
      draft.lookupTouched.push(key)
    }
  }
  watch(()=>collectMetadata(props.kind,draft),(current,previous)=>{
    if(applyingMetadata)return
    for(const key of Object.keys(current)){
      if(JSON.stringify(current[key])!==JSON.stringify(previous[key])&&!draft.lookupTouched.includes(key)){
        draft.lookupTouched.push(key)
      }
    }
  },{flush:'sync'})
}

function requestSupplement(){
  supplement.value=true
  titleInput.value?.focus()
}

async function selectMetadata(candidate,{local}) {
  applyingMetadata=true
  try{fillMetadata(props.kind,draft,candidate,new Set(draft.lookupTouched))}
  finally{applyingMetadata=false}
  metadataMessage.value='已补全可填写的字段。'
  if(local||!artworkUploader.value?.canFillArtwork()||!(candidate.cover_source||candidate.poster_source))return
  metadataBusy.value=true
  coverRequest=new AbortController()
  try {
    const file=await metadataArtwork(props.kind,candidate,{signal:coverRequest.signal})
    if(file && !(await artworkUploader.value?.fillArtwork(file))) metadataMessage.value='字段已补全，封面可在图片区重试上传。'
  } catch {
    if(!coverRequest.signal.aborted) metadataMessage.value='字段已补全，封面暂时无法下载，可手动添加。'
  } finally {metadataBusy.value=false}
}
const wanted = computed(()=>props.kind==='movie'&&draft.status==='wishlist')
const planned = computed(()=>props.kind==='trip'&&draft.status==='planned')
const stateNotice = ref('')
const error = ref('')
const saving = ref(false)
const closing = ref(false)
const minutesFromClock = computed(() => exerciseMinutes(draft.metadata.start_time,draft.metadata.end_time))
const totalPages = computed(() => Number(draft.metadata.total_pages)||0)
const readCount = computed(() => Math.min(totalPages.value,Math.max(0,Number(draft.pagesRead)||0)))
const readingProgress = computed(() => draft.status === 'finished' ? 100
  : totalPages.value && draft.pagesRead !== '' ? Math.round(readCount.value/totalPages.value*100) : Number(draft.progress)||0)
const movePace = computed(() => {
  const distance = Number(draft.distance), time = Number(minutesFromClock.value ?? draft.durationMinutes)
  return distance > 0 && time > 0 ? (time/distance).toFixed(1)+' 分／公里' : ''
})
const extraFields = computed(() => recordMetadata[props.kind].filter(field => !['total_pages','start_time','end_time'].includes(field.key)))

async function close() {
  if (saving.value || closing.value || photosBusy.value) return
  closing.value = true
  error.value = ''
  try {
    await Promise.all([photoUploader.value?.discard(),artworkUploader.value?.discard()])
    dialog.value?.close()
    emit('close')
  } catch (cause) {
    error.value = cause.message || '暂时无法清理未保存的照片，请重试。'
  } finally {
    closing.value = false
  }
}

function changeStatus(status) {
  if (draft.status === status) return
  draft.status = status
  if (props.kind==='book' && status==='finished') {
    draft.progress=100
    if (totalPages.value) draft.pagesRead=totalPages.value
    draft.end ||= draft.date > localDate() ? draft.date : localDate()
  }
  if (props.kind==='trip') {
    if (status==='planned') {
      draft.end=''
      draft.endCalendar=null
      draft.notes=''
      stateNotice.value='已将分项花费用作预算。返程日期和旅途感悟已清空。'
    } else {
      draft.packing=[]
      stateNotice.value='已保留分项花费。准备物品清单已清空。'
    }
  }
}

function addExpense(category) {
  const row={category,name:travelExpenseTypes[category],amount:'',note:''}
  const last=draft.expenses.findIndex(item=>item.category==='other')
  draft.expenses.splice(last<0||category==='other'?draft.expenses.length:last,0,row)
}
function entryPayload() {
  if (props.kind==='book') return {author:draft.author.trim(),translator:draft.translator.trim(),publisher:draft.publisher.trim(),
    progress:readingProgress.value,pages_read:totalPages.value && (draft.status==='finished' || draft.pagesRead!=='')
      ? draft.status==='finished' ? totalPages.value : readCount.value : null,rating:Number(draft.rating)||null}
  if (props.kind==='exercise') {
    const calories=draft.calories===''?null:Number(draft.calories)
    if (calories!==null && (!Number.isInteger(calories)||calories<0||calories>2147483647)) throw new Error('请输入非负整数千卡。')
    return { distance:draft.distance===''?undefined:Number(draft.distance), calories }
  }
  if (props.kind==='movie') {
    const actors=[...new Set(draft.actors.split(/[,，、]/).map(value=>value.trim()).filter(Boolean))]
    return { director:draft.director.trim(), actors, ...(wanted.value ? { plan_date:draft.date||null }
      : { rating:Number(draft.rating)||null,rewatch:draft.rewatch || Number(draft.metadata.rewatch_count)>1 }) }
  }
  return { companions:draft.companions.trim(),return_unknown:draft.returnUnknown,itinerary:draft.itinerary.trim(),expenses:cleanExpenses(draft.expenses),
    ...(payload.budget!=null?{budget:payload.budget}:{}), ...(payload.hotel?{hotel:payload.hotel}:{}),
    ...(Array.isArray(payload.foreign_expenses)?{foreign_expenses:payload.foreign_expenses}:{}),
    ...(planned.value ? {packing_list:draft.packing.filter(row=>row.name.trim()).map(row=>({name:row.name.trim(),checked:row.checked}))} : {}) }
}

function exerciseDuration() {
  const minutes = minutesFromClock.value ?? draft.durationMinutes
  const seconds = minutesToSeconds(minutes)
  const minimum = original?.duration_sec === 0 ? 0 : 1
  if (minutes === '' || !Number.isInteger(seconds) || seconds < minimum || seconds > 2147483647) {
    throw new Error('请输入有效的运动时长，最短 1 秒。')
  }
  return seconds
}

async function submit() {
  if (saving.value || closing.value || photosBusy.value) return
  const title = draft.title.trim()
  error.value = ''
  if (!title) {
    error.value = `请填写${item.value.titleLabel}。`
    titleInput.value.focus()
    return
  }
  saving.value = true
  const uploaders=[]
  function stage(uploader) {
    if (!uploader) return []
    const photos=uploader.beginSave()
    uploaders.push(uploader)
    return photos
  }
  try {
    const end = planned.value || draft.returnUnknown ? null : draft.end || null
    if ((!draft.date&&!wanted.value) || (props.kind==='trip'&&!planned.value&&!end&&!draft.returnUnknown) || (draft.status==='finished'&&!end)) throw new Error('请选择有效日期。')
    if (end && draft.date && end<draft.date) throw new Error('结束日期不能早于开始日期。')
    const date=draft.date||localDate()
    const entry = {
      ...(recordId ? { id: recordId } : {}),
      kind: props.kind,
      expectedUpdatedAt: original?.updated_at,
      title,
      record_date: date,
      end_date: end,
      notes: planned.value ? '' : draft.notes.trim(),
      category_id:draft.category_id,
      tags: [...new Set(draft.tags.split(/[,，、]/).map((tag) => tag.trim()).filter(Boolean))],
      status: draft.status,
      ...(props.kind === 'exercise' ? { duration_sec: exerciseDuration() } : {}),
      payload: { ...payload, ...cleanMetadata(props.kind,draft.metadata), ...entryPayload(),
        ...(hasArtwork?{
          metadata_touched:draft.lookupTouched,
          metadata_auto_fields:Object.keys(collectMetadata(props.kind,draft)).filter(key=>!draft.lookupTouched.includes(key)),
        }:{}),
        calendar_date: dateFields(date, draft.date ? draft.calendar : null),
        end_calendar_date: end ? dateFields(end, draft.endCalendar) : null },
    }
    if (photosEnabled) {
      const artwork=stage(artworkUploader.value)
      const gallery=wanted.value ? [] : stage(photoUploader.value)
      entry.images=[...artwork.filter(photo=>photo.path),...gallery]
      entry.payload.artwork_file=artwork[0]?.path?.split('/').at(-1) ?? null
      if (hasArtwork) entry[props.kind === 'movie' ? 'poster_url' : 'cover_url'] = artwork[0]?.url || null
    }
    const row = await saveEntry(entry, photosEnabled && !original ? { create: true } : undefined)
    uploaders.forEach(uploader=>uploader.finishSave(true))
    dialog.value?.close()
    clearDraft()
    let metadataNotice=''
    if(supplement.value && hasArtwork){
      try {
        await submitMetadataSupplement(props.kind,collectMetadata(props.kind,draft))
        metadataNotice='补录已提交。'
      } catch (cause) { metadataNotice='补录未提交。'+cause.message }
    }
    emit('saved',metadataNotice?{...row,metadataNotice}:row)
  } catch (cause) {
    uploaders.forEach(uploader=>uploader.finishSave(false))
    error.value = cause.message || '保存失败，请重试。'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <EditSheet ref="dialog" :title="(entry ? '编辑' : '新增') + item.label + '记录'" :caption="item.name" :icon="item.icon"
    :locked="saving || closing || photosBusy" @close="close" @submit="submit">
      <MetadataLookup v-if="hasArtwork" :kind="kind" :editing="Boolean(entry)" :record-id="recordId"
        :busy="saving||closing||photosBusy" @select="selectMetadata" @manual="requestSupplement" />
      <p v-if="metadataMessage" class="muted" role="status">{{ metadataMessage }}</p>
      <label v-if="supplement" class="flex items-center gap-2">
        <input v-model="supplement" type="checkbox"/> 保存时提交元数据补录
      </label>
      <CategoryRow v-if="!statusOptions" :module="kind" v-model="draft.category_id" />
      <div class="edit-sheet-section edit-sheet-grid">
        <div class="record-label full-width">
          <label :for="titleId">{{ item.titleLabel }}</label>
          <span class="record-title-field">
            <input :id="titleId" ref="titleInput" v-model="draft.title" class="field" required maxlength="300" :placeholder="item.titlePlaceholder" />
            
          </span>
        </div>
        
        <fieldset v-if="statusOptions" class="full-width rating-field">
          <legend>状态</legend>
          <div class="edit-choice-row">
            <button v-for="(label,value) in statusOptions" :key="value" type="button" class="edit-choice"
              :aria-pressed="draft.status === value" @click="changeStatus(value)">{{ label }}</button>
          </div>
        </fieldset>
        <CategoryRow v-if="statusOptions" :module="kind" v-model="draft.category_id" />
        <label v-if="kind === 'book'" class="record-label">
          作者
          <input v-model="draft.author" class="field" maxlength="160" />
        </label>
        <label v-if="kind === 'book'" class="record-label">
          译者（选填）
          <input v-model="draft.translator" class="field" maxlength="160" />
        </label>
        <label v-if="kind === 'movie'" class="record-label full-width">
          导演
          <input v-model="draft.director" class="field" maxlength="160" />
        </label>
        <label v-if="kind === 'trip'" class="record-label full-width">
          同行人
          <input v-model="draft.companions" class="field" maxlength="300" />
        </label>

        <DatePickerWithCalendar v-model="draft.date" v-model:details="draft.calendar"
          class="full-width" :label="wanted ? '计划日期（选填）' : planned ? '计划出发日期' : item.dateLabel" :required="!wanted" />
        <DatePickerWithCalendar v-if="kind === 'book' || (kind === 'trip' && !planned && !draft.returnUnknown)" class="full-width"
          v-model="draft.end" v-model:details="draft.endCalendar" :label="kind === 'book' ? '读完日期' : '返程日期'"
          :min="draft.date || undefined" :required="kind === 'trip' || draft.status==='finished'" />
        <label v-if="kind==='trip' && !planned" class="full-width inline-flex items-center gap-2"><input v-model="draft.returnUnknown" type="checkbox" /> 返程日期未定</label>

        <template v-if="kind === 'book'">
          <label class="record-label">总页数
            <input v-model.number="draft.metadata.total_pages" class="field" type="number" inputmode="numeric" min="1" max="100000" />
          </label>
          <label v-if="totalPages" class="record-label">已读页数
            <input :value="draft.status==='finished' ? totalPages : draft.pagesRead" @input="draft.pagesRead=$event.target.value"
              class="field" type="number" inputmode="numeric" min="0" :max="totalPages" :readonly="draft.status==='finished'" />
          </label>
          <label class="record-label full-width">
            <span class="flex justify-between tabular-nums">阅读进度（%）<output>{{ readingProgress }}%</output></span>
            <input :value="readingProgress" aria-label="阅读进度（%）" type="range" min="0" max="100"
              :disabled="draft.status==='finished'"
              @input="draft.progress=Number($event.target.value); if(totalPages) draft.pagesRead=Math.round(totalPages*draft.progress/100)" />
          </label>
        </template>

        <template v-if="kind === 'exercise'">
          <label class="record-label">开始时间<input v-model="draft.metadata.start_time" class="field" type="time" /></label>
          <label class="record-label">结束时间<input v-model="draft.metadata.end_time" class="field" type="time" /></label>
          <div class="edit-sheet-grid exercise-fields full-width">
          <label class="record-label">
            时长（分）
            <input :value="minutesFromClock ?? draft.durationMinutes" @input="draft.durationMinutes=$event.target.value"
              class="field tabular-nums" type="number" min="0" step="any" required :readonly="minutesFromClock!=null" />
          </label>
          <label class="record-label">
            距离（公里）
            <input v-model.number="draft.distance" class="field" type="number" min="0" step="0.01" />
          </label>
          <label class="record-label">
            热量消耗（千卡）
            <input v-model.number="draft.calories" class="field" type="number" min="0" step="1" />
          </label>
          </div>
          <p v-if="movePace" class="muted full-width tabular-nums">配速 {{ movePace }}</p>
        </template>

        <label v-if="kind === 'movie' && !wanted" class="rewatch-label">
          <input v-model="draft.rewatch" type="checkbox" />
          标记为二刷
        </label>

        <fieldset v-if="kind === 'book' || (kind === 'movie' && !wanted)" class="rating-field full-width">
          <legend>评分</legend>
          <div class="stars">
            <button v-for="rating in 5" :key="rating" type="button" class="star-button"
              :class="{ filled: rating <= draft.rating }" :aria-pressed="rating === draft.rating"
              :aria-label="`${rating} 星`" @click="draft.rating = draft.rating === rating ? 0 : rating">
              <StarHalf v-if="draft.rating===rating-.5" :size="22" class="half-star" aria-hidden="true" />
              <Star v-else :size="22" aria-hidden="true" />
            </button>
          </div>
          <div class="rating-range">
            <input v-model.number="draft.rating" type="range" min="0" max="5" step=".5" aria-label="微调评分" />
            <button type="button" class="text-button" @click="draft.rating=0">{{ draft.rating ? draft.rating+' 星 · 清除' : '不打分' }}</button>
          </div>
        </fieldset>

      </div>

      <div class="edit-sheet-section">
          <label v-if="kind==='trip'" class="record-label">
            {{ planned ? '期待简述' : '行程简述' }}
            <textarea v-model="draft.itinerary" class="field" rows="3" maxlength="6000"></textarea>
          </label>

        <label v-if="!planned" class="record-label full-width">
          {{ wanted ? '期待点' : item.notesLabel }}
          <textarea v-model="draft.notes" class="field" rows="4" maxlength="10000"></textarea>
        </label>
        <label class="record-label full-width">
          标签
          <input v-model="draft.tags" class="field" maxlength="240" placeholder="多个标签用逗号或顿号分隔" />
        </label>
      </div>

      <p v-if="stateNotice" role="status" class="muted">{{ stateNotice }}</p>
      <fieldset v-if="kind==='trip'" class="edit-sheet-section">
        <legend>{{ planned ? '分项预算' : '分项花费' }}</legend>
        <div class="edit-choice-row"><button v-for="[key,label] in expensePresets" :key="key" type="button" class="edit-choice" :title="key==='transport'?'机票、高铁或长途客车':label" @click="addExpense(key)">{{ label }}</button></div>
        <div v-for="(row,index) in draft.expenses" :key="index" class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <input v-model="row.name" class="field" maxlength="64" aria-label="分项名称" :placeholder="travelExpenseTypes[row.category]" />
          <input v-model="row.amount" class="field tabular-nums" type="number" min="0" max="9999999999" step="0.01" aria-label="金额（元）" placeholder="金额（元）" />
          <input v-model="row.note" class="field" maxlength="160" aria-label="花费备注" placeholder="备注（选填）" />
          <button type="button" class="btn btn-quiet" @click="draft.expenses.splice(index,1)">删除此项</button>
        </div>
        <div class="flex flex-wrap justify-between items-center gap-2">
          
          <span class="tabular-nums ml-auto text-right">合计 ¥{{ travelTotal(draft.expenses).toFixed(2) }}</span>
        </div>
      </fieldset>
      <fieldset v-if="planned" class="edit-sheet-section">
        <legend>准备物品清单</legend>
        <div v-for="(row,index) in draft.packing" :key="index" class="flex flex-wrap items-center gap-2">
          <label class="inline-flex items-center gap-1 min-h-11"><input v-model="row.checked" type="checkbox" /> 已准备</label>
          <input v-model="row.name" class="field min-w-0 grow" maxlength="120" aria-label="物品名称" placeholder="物品名称" />
          <button type="button" class="btn btn-quiet" @click="draft.packing.splice(index,1)">删除</button>
        </div>
        <button type="button" class="btn btn-quiet justify-self-start" @click="draft.packing.push({name:'',checked:false})">添加物品</button>
      </fieldset>
      <details class="edit-extra">
        <summary>更多信息 <ChevronDown :size="15" aria-hidden="true" /></summary>
        <div class="edit-sheet-grid">
          <label v-if="kind==='book'" class="record-label full-width">出版社<input v-model="draft.publisher" class="field" maxlength="160" /></label>
          <label v-if="kind==='movie'" class="record-label full-width">演员
            <input v-model="draft.actors" class="field" maxlength="600" placeholder="用顿号分隔" />
          </label>
          <label v-for="field in extraFields" :key="field.key" class="record-label" :class="{ 'full-width':field.wide }">
            {{ field.label }}
            <select v-if="field.options" v-model="draft.metadata[field.key]" class="field">
              <option value="">未填写</option><option v-for="option in field.options" :key="option">{{ option }}</option>
            </select>
            <textarea v-else-if="field.type==='textarea'" v-model="draft.metadata[field.key]" class="field" rows="3" :maxlength="field.limit" />
            <input v-else v-model="draft.metadata[field.key]" class="field" :type="field.type || 'text'" :maxlength="field.limit"
              :min="field.min" :max="field.max" :step="field.step" />
          </label>
        </div>
      </details>
      <fieldset v-if="photosEnabled" class="edit-sheet-section record-attachments">
        <legend>图片</legend>
        <PhotoUploader v-if="hasArtwork" ref="artworkUploader" :kind="kind" :record-id="recordId" :images="initialArtwork"
          artwork :heading="kind==='book'?'封面':'海报'" :limit="1" :disabled="saving || closing" @busy="artworkBusy = $event" />
        <PhotoUploader v-if="hasGallery" v-show="!wanted && !planned" ref="photoUploader" :kind="kind" :record-id="recordId" :images="initialPhotos"
          :limit="galleryLimits[kind]" :disabled="saving || closing" @busy="galleryBusy = $event" />
      </fieldset>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <template #actions>
        <button type="submit" class="btn btn-primary" :disabled="saving || closing || photosBusy">{{ saving ? '正在保存…' : '保存记录' }}</button>
      </template>
  </EditSheet>
</template>

<style scoped>
.record-label {
  display: grid;
  gap: 0.38rem;
  min-width: 0;
  font-size: 0.86rem;
  font-weight: 600;
}
.record-label .field {
  width: 100%;
  min-width: 0;
  font-size: 0.94rem;
  font-weight: 400;
}
.record-label textarea { resize: vertical; }
.full-width { grid-column: 1 / -1; }
.record-title-field { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:8px; }
.record-title-field .btn { min-height:44px; padding-inline:8px; white-space:nowrap; }
.title-lookup { display:flex; flex-wrap:wrap; gap:6px; }
.title-lookup p { width:100%; }
.title-lookup button { max-width:100%; overflow-wrap:anywhere; }
.edit-sheet-grid.exercise-fields { grid-template-columns:repeat(3,minmax(0,1fr)); }
.rating-range { display:flex; align-items:center; gap:8px; }
.rating-range input { min-width:0; flex:1; }
.rating-range button { min-height:40px; white-space:nowrap; }
.half-star { color:var(--gold-ink); fill:currentColor; }
.record-attachments :deep(.photo-uploader) { border:0; padding:0; }
.rewatch-label {
  display: flex;
  align-items: center;
  align-self: end;
  min-height: 2.6rem;
  gap: 0.55rem;
  font-size: 0.9rem;
}
.rewatch-label input { accent-color: var(--accent); }
.rating-field {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
  font-size: 0.86rem;
  font-weight: 600;
}
.stars { display:flex; gap:4px; }
.star-button {
  min-width:40px;
  min-height:44px;
  display: grid;
  place-items: center;
  padding: 0.25rem;
  color: var(--muted);
  background: transparent;
  border: 0;
  border-radius: 0.35rem;
  cursor: pointer;
}
.star-button:focus-visible { outline: 2px solid var(--accent); }
.star-button.filled { color: #ae7835; }
.star-button.filled svg { fill: currentColor; }
</style>
