<script setup>
import { useFormDraft } from '../../lib/useFormDraft.js'
import { computed, onMounted, reactive, ref } from 'vue'
import { Star, X } from 'lucide-vue-next'
import { saveEntry } from '../../repository/index.ts'
import { localDate, minutesToSeconds, toDisplayMinutes } from '../../lib/dates.js'
import { recordPhotoImages } from '../../repository/index.ts'
import PhotoUploader from './PhotoUploader.vue'
import DatePickerWithCalendar from '../DatePickerWithCalendar.vue'
import { dateFields } from '../../utils/chinadate.js'
import { recordKinds } from './recordKinds.js'
import { cleanExpenses, recordStatus, recordStatuses, sameArtwork, travelExpenseTypes, travelTotal } from '../../lib/wanxiang.js'

const props = defineProps({
  kind: { type: String, required: true },
  entry: { type: Object, default: null },
  initialStatus: { type:String, default:'' },
})
const emit = defineEmits(['close', 'saved'])
const item = computed(() => recordKinds[props.kind])
const original = props.entry
const payload = original?.payload ?? {}
const statusOptions = recordStatuses[props.kind]
const hasArtwork = ['book','movie'].includes(props.kind)
const hasGallery = ['movie','trip'].includes(props.kind)
const photosEnabled = hasArtwork || hasGallery
const recordId = original?.id ?? (photosEnabled ? crypto.randomUUID() : null)
const storedPhotos = original && photosEnabled ? recordPhotoImages(original) : []
const initialArtwork = storedPhotos.filter(photo=>sameArtwork(photo,payload.artwork_file)).slice(0,1)
const initialPhotos = storedPhotos.filter(photo=>!sameArtwork(photo,payload.artwork_file))
const initialStatus = recordStatus(props.kind,original?.status ?? props.initialStatus)
const textValue = (value) => typeof value === 'string' ? value : ''
const draft = reactive({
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
  expenses: (payload.expenses ?? []).map(row=>({category:row.category,amount:row.amount,note:textValue(row.note)})),
  packing: (payload.packing_list ?? []).map(row=>({name:row.name,checked:Boolean(row.checked)})),
})
const clearDraft = useFormDraft('record:' + props.kind + ':' + (original?.id ?? 'new'), draft, { version: original?.updated_at })
const dialog = ref()
const titleInput = ref()
const photoUploader = ref()
const artworkUploader = ref()
const galleryBusy = ref(false)
const artworkBusy = ref(false)
const photosBusy = computed(()=>galleryBusy.value||artworkBusy.value)
const wanted = computed(()=>props.kind==='movie'&&draft.status==='wishlist')
const planned = computed(()=>props.kind==='trip'&&draft.status==='planned')
const stateNotice = ref('')
const error = ref('')
const saving = ref(false)
const closing = ref(false)

onMounted(() => {
  dialog.value.showModal()
  titleInput.value.focus()
})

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

function changeStatus(event) {
  const status=event.target.value
  if (props.kind==='book' && status==='finished') {
    draft.progress=100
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

function entryPayload() {
  if (props.kind==='book') return {author:draft.author.trim(),translator:draft.translator.trim(),publisher:draft.publisher.trim(),
    progress:draft.status==='finished'?100:Number(draft.progress),rating:draft.rating||undefined}
  if (props.kind==='exercise') {
    const calories=draft.calories===''?null:Number(draft.calories)
    if (calories!==null && (!Number.isInteger(calories)||calories<0||calories>2147483647)) throw new Error('请输入非负整数千卡。')
    return { distance:draft.distance===''?undefined:Number(draft.distance), calories }
  }
  if (props.kind==='movie') {
    const actors=[...new Set(draft.actors.split(/[,，、]/).map(value=>value.trim()).filter(Boolean))]
    return { director:draft.director.trim(), actors, ...(wanted.value ? { plan_date:draft.date||null } : { rating:draft.rating||undefined,rewatch:draft.rewatch }) }
  }
  return { companions:draft.companions.trim(),itinerary:draft.itinerary.trim(),expenses:cleanExpenses(draft.expenses),
    ...(payload.budget!=null?{budget:payload.budget}:{}), ...(payload.hotel?{hotel:payload.hotel}:{}),
    ...(Array.isArray(payload.foreign_expenses)?{foreign_expenses:payload.foreign_expenses}:{}),
    ...(planned.value ? {packing_list:draft.packing.filter(row=>row.name.trim()).map(row=>({name:row.name.trim(),checked:row.checked}))} : {}) }
}

function exerciseDuration() {
  const seconds = minutesToSeconds(draft.durationMinutes)
  const minimum = original?.duration_sec === 0 ? 0 : 1
  if (draft.durationMinutes === '' || !Number.isInteger(seconds) || seconds < minimum || seconds > 2147483647) {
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
    if ((!draft.date&&!wanted.value) || (props.kind==='trip'&&!planned.value&&!draft.end) || (draft.status==='finished'&&!draft.end)) throw new Error('请选择有效日期。')
    if (draft.end && draft.date && draft.end<draft.date) throw new Error('结束日期不能早于开始日期。')
    const date=draft.date||localDate()
    const entry = {
      ...(recordId ? { id: recordId } : {}),
      kind: props.kind,
      expectedUpdatedAt: original?.updated_at,
      title,
      record_date: date,
      end_date: planned.value ? null : draft.end || null,
      notes: planned.value ? '' : draft.notes.trim(),
      tags: [...new Set(draft.tags.split(/[,，、]/).map((tag) => tag.trim()).filter(Boolean))],
      status: draft.status,
      ...(props.kind === 'exercise' ? { duration_sec: exerciseDuration() } : {}),
      payload: { ...entryPayload(), calendar_date: dateFields(date, draft.date ? draft.calendar : null),
        end_calendar_date: draft.end ? dateFields(draft.end, draft.endCalendar) : null },
    }
    if (props.kind === 'movie') entry.poster_url = null
    if (photosEnabled) {
      const artwork=stage(artworkUploader.value)
      const gallery=wanted.value ? [] : stage(photoUploader.value)
      entry.images=[...artwork,...gallery]
      entry.payload.artwork_file=artwork[0]?.path?.split('/').at(-1) ?? null
    }
    const row = await saveEntry(entry, photosEnabled && !original ? { create: true } : undefined)
    uploaders.forEach(uploader=>uploader.finishSave(true))
    dialog.value?.close()
    clearDraft()
    emit('saved', row)
  } catch (cause) {
    uploaders.forEach(uploader=>uploader.finishSave(false))
    error.value = cause.message || '保存失败，请重试。'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <dialog ref="dialog" class="record-dialog panel" aria-labelledby="record-editor-title" @cancel.prevent="close">
    <form class="record-form" @submit.prevent="submit">
      <header class="dialog-header">
        <h2 id="record-editor-title">{{ entry ? '编辑' : '新增' }}{{ item.label }}记录</h2>
        <button type="button" class="btn btn-quiet close-button" aria-label="关闭编辑窗口" :disabled="saving || closing || photosBusy" @click="close">
          <X :size="19" aria-hidden="true" />
        </button>
      </header>

      <div class="form-grid grid sm:grid-cols-2">
        <label class="record-label">
          {{ item.titleLabel }}
          <input ref="titleInput" v-model="draft.title" class="field" required maxlength="300" :placeholder="item.titlePlaceholder" />
        </label>
        <label v-if="kind === 'book'" class="record-label">
          作者
          <input v-model="draft.author" class="field" maxlength="160" />
        </label>
        <label v-if="kind === 'movie'" class="record-label">
          导演
          <input v-model="draft.director" class="field" maxlength="160" />
        </label>
        <label v-if="kind === 'movie'" class="record-label">演员
          <input v-model="draft.actors" class="field" maxlength="600" placeholder="用顿号分隔" />
        </label>
        <template v-if="kind==='book'">
          <label class="record-label">译者<input v-model="draft.translator" class="field" maxlength="160" /></label>
          <label class="record-label">出版社<input v-model="draft.publisher" class="field" maxlength="160" /></label>
        </template>
        <label v-if="kind === 'trip'" class="record-label">
          同行人
          <input v-model="draft.companions" class="field" maxlength="300" />
        </label>

        <label v-if="statusOptions" class="record-label">状态
          <select v-model="draft.status" class="field" @change="changeStatus">
            <option v-for="(label,value) in statusOptions" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <DatePickerWithCalendar v-model="draft.date" v-model:details="draft.calendar"
          :label="wanted ? '计划日期（选填）' : planned ? '计划出发日期' : item.dateLabel" :required="!wanted" />
        <DatePickerWithCalendar v-if="kind === 'book' || (kind === 'trip' && !planned)" v-model="draft.end" v-model:details="draft.endCalendar"
          :label="kind === 'book' ? '读完日期' : '返程日期'" :min="draft.date || undefined" :required="kind === 'trip' || draft.status==='finished'" />

        <template v-if="kind === 'book'">
          <label class="record-label">
            阅读进度（%）
            <input v-model.number="draft.progress" class="field" type="number" min="0" max="100" step="1" required :readonly="draft.status === 'finished'" />
          </label>
        </template>

        <template v-if="kind === 'exercise'">
          <label class="record-label">
            时长（分）
            <input v-model.number="draft.durationMinutes" class="field tabular-nums" type="number" min="0" step="any" required />
          </label>
          <label class="record-label">
            距离（公里）
            <input v-model.number="draft.distance" class="field" type="number" min="0" step="0.01" />
          </label>
          <label class="record-label">
            热量消耗（千卡）
            <input v-model.number="draft.calories" class="field" type="number" min="0" step="1" />
          </label>
        </template>

        <label v-if="kind === 'movie' && !wanted" class="rewatch-label">
          <input v-model="draft.rewatch" type="checkbox" />
          标记为二刷
        </label>

        <fieldset v-if="kind === 'book' || (kind === 'movie' && !wanted)" class="rating-field">
          <legend>评分</legend>
          <div class="stars">
            <button v-for="rating in 5" :key="rating" type="button" class="star-button"
              :class="{ filled: rating <= draft.rating }" :aria-pressed="rating === draft.rating"
              :aria-label="`${rating} 星`" @click="draft.rating = draft.rating === rating ? 0 : rating">
              <Star :size="22" aria-hidden="true" />
            </button>
          </div>
        </fieldset>

        <template v-if="kind === 'trip'">
          <label class="record-label full-width">
            {{ planned ? '期待简述' : '行程简述' }}
            <textarea v-model="draft.itinerary" class="field" rows="3" maxlength="6000"></textarea>
          </label>
        </template>

        <label v-if="!planned" class="record-label full-width">
          {{ wanted ? '备注' : item.notesLabel }}
          <textarea v-model="draft.notes" class="field" rows="4" maxlength="10000"></textarea>
        </label>
        <label v-if="!wanted && !planned" class="record-label full-width">
          标签
          <input v-model="draft.tags" class="field" maxlength="240" placeholder="多个标签用逗号或顿号分隔" />
        </label>
      </div>

      <p v-if="stateNotice" role="status" class="muted">{{ stateNotice }}</p>
      <fieldset v-if="kind==='trip'" class="grid gap-2">
        <legend>{{ planned ? '分项预算' : '分项花费' }}</legend>
        <div v-for="(row,index) in draft.expenses" :key="index" class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <select v-model="row.category" class="field" aria-label="花费类别">
            <option v-for="(label,key) in travelExpenseTypes" :key="key" :value="key">{{ label }}</option>
          </select>
          <input v-model="row.amount" class="field tabular-nums" type="number" min="0" max="9999999999" step="0.01" aria-label="金额（元）" placeholder="金额（元）" />
          <input v-model="row.note" class="field" maxlength="160" aria-label="花费备注" placeholder="备注（选填）" />
          <button type="button" class="btn btn-quiet" @click="draft.expenses.splice(index,1)">删除此项</button>
        </div>
        <div class="flex flex-wrap justify-between items-center gap-2">
          <button type="button" class="btn btn-quiet" @click="draft.expenses.push({category:'hotel',amount:'',note:''})">添加分项</button>
          <span class="tabular-nums">合计 ¥{{ travelTotal(draft.expenses).toFixed(2) }}</span>
        </div>
      </fieldset>
      <fieldset v-if="planned" class="grid gap-2">
        <legend>准备物品清单</legend>
        <div v-for="(row,index) in draft.packing" :key="index" class="flex flex-wrap items-center gap-2">
          <label class="inline-flex items-center gap-1 min-h-11"><input v-model="row.checked" type="checkbox" /> 已准备</label>
          <input v-model="row.name" class="field min-w-0 grow" maxlength="120" aria-label="物品名称" placeholder="物品名称" />
          <button type="button" class="btn btn-quiet" @click="draft.packing.splice(index,1)">删除</button>
        </div>
        <button type="button" class="btn btn-quiet justify-self-start" @click="draft.packing.push({name:'',checked:false})">添加物品</button>
      </fieldset>
      <PhotoUploader v-if="hasArtwork" ref="artworkUploader" :kind="kind" :record-id="recordId" :images="initialArtwork"
        :heading="kind==='book'?'封面图片':'海报图片'" :limit="1" :disabled="saving || closing" @busy="artworkBusy = $event" />
      <PhotoUploader v-if="hasGallery" v-show="!wanted && !planned" ref="photoUploader" :kind="kind" :record-id="recordId" :images="initialPhotos"
        :limit="kind === 'movie' ? 9 : 12" :disabled="saving || closing" @busy="galleryBusy = $event" />
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <footer class="dialog-actions">
        <button type="button" class="btn btn-quiet" :disabled="saving || closing || photosBusy" @click="close">取消</button>
        <button type="submit" class="btn btn-primary" :disabled="saving || closing || photosBusy">{{ saving ? '正在保存…' : '保存记录' }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.record-dialog {
  width: min(calc(100% - 1.5rem), 39rem);
  max-width: none;
  max-height: min(88dvh, 48rem);
  margin: auto;
  padding: clamp(1rem, 3vw, 1.65rem);
  color: var(--text);
  overflow: auto;
}
.record-dialog::backdrop { background: rgb(18 22 34 / 55%); }
.record-form { display: grid; gap: 1rem; }
.dialog-header,
.dialog-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.65rem;
}
.dialog-header h2 {
  margin: 0;
  font-family: var(--serif);
  font-size: 1.4rem;
  font-weight: 650;
}
.dialog-actions { justify-content: flex-end; }
.close-button { padding: 0.4rem; }
.form-grid { gap: 0.85rem 1rem; }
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
.stars { display: flex; flex-wrap: wrap; gap: 0.15rem; }
.star-button {
  min-width: 2rem;
  min-height: 2rem;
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
