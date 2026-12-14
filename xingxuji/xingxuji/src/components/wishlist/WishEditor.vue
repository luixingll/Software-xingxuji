<script setup>
import CategoryRow from '../records/CategoryRow.vue'
import {categoryFor} from '../../lib/categories.js'

import { useFormDraft } from '../../lib/useFormDraft.js'
import { computed, reactive, ref, watch } from 'vue'
import { Sparkles } from 'lucide-vue-next'
import EditSheet from '../EditSheet.vue'
import PhotoUploader from '../records/PhotoUploader.vue'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import { coverImages, wishCategories, wishPriorities } from '../../lib/wishlist.js'
import { saveWish, saveWishLog } from '../../repository/index.ts'
import { appStore } from '../../stores/appStore.js'
import { localWishDetails } from '../../lib/localRecordDetails.js'
import { searchRecords } from '../../lib/recordSearch.js'
import { localDate } from '../../lib/dates.js'

const props = defineProps({ mode: { type: String, required: true }, wish: Object, log: Object })
const emit = defineEmits(['close','saved'])
const isWish = props.mode === 'wish'
const id = (isWish ? props.wish?.id : props.log?.id) ?? crypto.randomUUID()
const label = isWish ? (props.wish ? '编辑愿望' : '新增愿望') : { progress: '记一笔', fulfill: '实现愿望', edit: '编辑记录' }[props.mode]
const photos = isWish ? coverImages(props.wish) : props.log?.image_urls ?? []
const draft = reactive({ category_id:categoryFor('wish',props.wish), title: props.wish?.title ?? '', category: props.wish?.category ?? '想做',
  time_type: props.wish?.time_type ?? 'someday', target_month: props.wish?.target_month ?? '',
  priority: props.wish?.priority ?? 'normal', description: props.wish?.description ?? '', content: props.log?.content ?? '',
  local_details:localWishDetails(props.wish?.local_details,props.wish?.target_month) })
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
const relationQuery = ref('')
const relationResults = ref([])
const relationNotice = ref('')
const searching = ref(false)
const relatedKinds = ['book','trip','essay']
const doneSteps = computed(()=>draft.local_details.steps.filter(step=>step.name.trim()&&step.done).length)
const targetDayRange = computed(() => {
  if (!targetDate.value) return {}
  const [year,month] = targetDate.value.split('-').map(Number)
  return { min:targetDate.value.slice(0,7)+'-01',max:localDate(new Date(Date.UTC(year,month,0,12))) }
})
watch(()=>targetDate.value.slice(0,7),month=>{
  if (!draft.local_details.targetDay?.startsWith(month)) draft.local_details.targetDay=null
})

async function findRelated() {
  if (searching.value || !relationQuery.value.trim()) return
  searching.value = true
  relationNotice.value = ''
  try {
    relationResults.value = (await Promise.all(relatedKinds.map(kind=>searchRecords({term:relationQuery.value,kind}))))
      .flat().filter(row=>!draft.local_details.related.some(link=>link.id===row.id)).slice(0,8)
    if (!relationResults.value.length) relationNotice.value='档案里暂无匹配记录。'
  } catch { relationNotice.value = '暂时无法查找关联记录。' }
  finally { searching.value=false }
}
function attachRecord(row) {
  if (draft.local_details.related.length>=6 || draft.local_details.related.some(link=>link.id===row.id)) return
  draft.local_details.related.push({ kind:row.kind,id:row.id,title:row.title })
  relationResults.value=relationResults.value.filter(item=>item.id!==row.id)
}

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
    const targetMonth = draft.time_type==='dated' ? targetDate.value.slice(0,7) : ''
    const row = isWish ? await saveWish(id, { ...draft, target_month:targetMonth, local_details:localWishDetails(draft.local_details,targetMonth),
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
  <EditSheet :title="label" caption="星愿罐" :icon="Sparkles" :locked="locked" @close="close" @submit="save">
    <CategoryRow v-if="isWish" module="wish" v-model="draft.category_id" />
      <div v-if="isWish" class="edit-sheet-section">

        <label class="field">标题<input v-model="draft.title" type="text" maxlength="160" placeholder="想做什么，一句话说清" required /></label>
        
        <fieldset><legend>优先级</legend><div class="edit-choice-row">
          <button v-for="(name,key) in wishPriorities" :key="key" type="button" class="edit-choice"
            :aria-pressed="draft.priority===key" @click="draft.priority=key">{{ name }}</button>
        </div></fieldset>
        <fieldset class="min-w-0">
          <legend class="wish-legend">期望时间</legend>
          <div class="flex flex-wrap gap-1">
            <label class="wish-radio wish-touch"><input v-model="draft.time_type" type="radio" value="someday" /> 暂不确定</label>
            <label class="wish-radio wish-touch"><input v-model="draft.time_type" type="radio" value="dated" /> 选一个月份</label>
          </div>
          <label v-if="draft.time_type === 'dated'" class="field">期望月份（选填）
            <DatePickerWithCalendar v-model="targetDate" v-model:details="targetCalendar" label="目标月份" month-only />
          </label>
          <label v-if="appStore.localArchive && draft.time_type==='dated' && targetDate" class="field">具体日期（选填）
            <input v-model="draft.local_details.targetDay" type="date" v-bind="targetDayRange" />
          </label>
        </fieldset>
        <label class="field">为什么想<textarea v-model="draft.description" class="field" rows="3" maxlength="6000" placeholder="写下想实现这个愿望的原因"></textarea></label>
      </div>
      <template v-else>
        <p class="wish-log-context muted">{{ wish.title }}</p>
        <label class="field">{{ mode === 'fulfill' ? '实现感受（选填）' : '感受' }}
          <textarea v-model="draft.content" class="field" rows="4" maxlength="6000"></textarea>
        </label>
        <p v-if="mode === 'fulfill'" class="muted">感受与照片可以留空。</p>
      </template>
      <fieldset v-if="isWish && appStore.localArchive" class="edit-sheet-section">
        <legend>实现路径</legend>
        <p class="muted tabular-nums">{{ doneSteps }} / {{ draft.local_details.steps.length }} 已完成</p>
        <div v-for="(step,index) in draft.local_details.steps" :key="index" class="wish-step">
          <input v-model="step.done" type="checkbox" :aria-label="`第 ${index+1} 步已完成`" />
          <input v-model="step.name" class="field" :aria-label="`步骤 ${index+1}`" maxlength="120" placeholder="写下可执行的一步" />
          <button type="button" class="icon-btn" :aria-label="`删除步骤 ${index+1}`" @click="draft.local_details.steps.splice(index,1)">✕</button>
        </div>
        <button class="btn btn-quiet justify-self-start" type="button" :disabled="draft.local_details.steps.length>=30"
          @click="draft.local_details.steps.push({name:'',done:false})">添加步骤</button>
        <label class="field">关联记录<input v-model="relationQuery" maxlength="100" placeholder="搜索读书、旅行或随笔" @keydown.enter.prevent="findRelated" /></label>
        <button type="button" class="btn btn-quiet justify-self-start" :disabled="searching || !relationQuery.trim() || draft.local_details.related.length>=6"
          @click="findRelated">查找记录</button>
        <p v-if="relationNotice" class="muted" role="status">{{ relationNotice }}</p>
        <button v-for="row in relationResults" :key="row.id" type="button" class="btn btn-quiet" @click="attachRecord(row)">{{ row.title }}</button>
        <button v-for="row in draft.local_details.related" :key="row.id" type="button" class="btn btn-quiet" :aria-label="`移除关联 ${row.title}`"
          @click="draft.local_details.related=draft.local_details.related.filter(link=>link.id!==row.id)">✕ {{ row.title }}</button>

        <label class="field">标签<input v-model="draft.local_details.tags" maxlength="600" placeholder="用逗号分隔" /></label>
      </fieldset>
      <PhotoUploader ref="uploader" :kind="isWish ? 'wish-cover' : 'wish-log'" :record-id="id" :images="photos"
        :limit="isWish ? 1 : 6" :disabled="working" @busy="photosBusy = $event" />
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <template #actions>
        <button type="submit" class="btn btn-primary wish-touch" :disabled="locked">
          {{ working ? '正在保存…' : mode === 'fulfill' ? '确认实现' : '保存' }}
        </button>
      </template>
  </EditSheet>
</template>

<style scoped>
.wish-log-context { margin: 0; overflow-wrap: anywhere; }
.wish-radio { display: flex; align-items: center; padding: .25rem .55rem; gap: .4rem; }
.wish-legend { font-weight: 650; font-size: .85rem; }
.wish-step { display:grid; grid-template-columns:auto minmax(0,1fr) 36px; gap:8px; align-items:center; }
</style>
