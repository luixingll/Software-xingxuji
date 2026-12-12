<script setup>
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Mic, MicOff, Sparkles } from 'lucide-vue-next'
import PageHeader from '../components/PageHeader.vue'
import ArchiveReviewFields from '../components/archive/ArchiveReviewFields.vue'
import HabitEditor from '../components/habits/HabitEditor.vue'
import { activeArchiveId, user } from '../repository/index.ts'
import { localDate } from '../lib/dates.js'
import { archiveSchemas, localArchiveResult, matchArchiveHabit, validateArchiveResult } from '../lib/ai/archiveValidation.js'
import { classifyArchive } from '../lib/ai/archiveRules.js'
import { archiveReferences, insertReviewedArchive } from '../lib/ai/archiveWrites.js'
import { archiveSourceLimit } from '../lib/ai/archivePrompt.js'
import { parseArchiveInput } from '../lib/ai/archiveInference.js'
import { useModelManager } from '../lib/ai/useModelManager.js'
import { useArchiveVoice } from '../lib/ai/useArchiveVoice.js'
import { archiveSaving, archiveSession as session, resetArchiveSession } from '../lib/ai/archiveSession.js'
import { isNativeApp } from '../utils/platform.ts'

const router = useRouter()
const route = useRoute()
const appBack = inject('xingxuji-back')
const manager=useModelManager()
const {state:model,ready:archiveReady,statusLabel}=manager
const scope = computed(()=>activeArchiveId.value || user.value?.id)
const current = ref(null)
const editingBusy = ref(false)
const busy = computed(()=>archiveSaving.value || editingBusy.value)
const edit = ref(null)
const createHabitOpen = ref(false)
const error = ref('')
const parsedScope = computed(()=>session.scope===scope.value)
const issues = computed(()=>(edit.value || session.result)?.warnings??[])
const voice=useArchiveVoice(transcript=>{
  session.source=[session.source.trim(),transcript].filter(Boolean).join('\n').slice(0,archiveSourceLimit)
})
const voiceHint=computed(()=>voice.denied.value?'麦克风权限未开启':voice.available.value?'按住录音，松开结束，最长 60 秒':'设备的离线语音识别不可用')
let voicePointer
function holdVoice(event) {
  if (!event.isPrimary || event.button!==0 || voicePointer!==undefined) return
  voicePointer=event.pointerId
  event.currentTarget.setPointerCapture(event.pointerId)
  void voice.start()
}
function releaseVoice(event) {
  if (event.pointerId!==voicePointer) return
  voicePointer=undefined
  void voice.stop(event.type==='pointerup')
}
const inputLocked=computed(()=>!archiveReady.value || Boolean(current.value||session.result||busy.value))
const habitDraft = computed(()=>edit.value || session.result)
const canCreateHabit = computed(()=>habitDraft.value?.module==='habit_checkin' && habitDraft.value.hardErrors.includes('habit_name'))

watch(scope, target=>{
  current.value?.abort()
  void voice.stop(false)
  if(session.scope!==target) {
    resetArchiveSession(target)
    finishEditing()
  }
}, {immediate:true})
onBeforeUnmount(()=>{ current.value?.abort() })
onMounted(()=>void manager.initialize())
watch(archiveReady, ready=>{ if(!ready) { current.value?.abort(); void voice.stop(false) } })
watch(()=>route.name,name=>{
  if(name!=='smart-entry-edit') edit.value=null
  else if(!edit.value) void router.replace({name:'smart-entry'})
},{immediate:true})

function finishEditing() {
  edit.value = null
  createHabitOpen.value=false
  if(route.name==='smart-entry-edit') appBack()
}

function beginEditing() {
  error.value=''
  edit.value=JSON.parse(JSON.stringify(session.result))
  void router.push({name:'smart-entry-edit',params:{module:edit.value.module}})
}

function cancel() {
  const request=current.value
  current.value=null
  request?.abort()
  session.result=null
  session.parsedSource=''
  session.parsedDay=null
  session.finished=''
  error.value=''
  finishEditing()
}

async function parse() {
  if (!archiveReady.value || current.value || busy.value || voice.recording.value || !scope.value) return
  const source=session.source.trim()
  const request=new AbortController()
  const owner=scope.value
  const now=new Date()
  current.value=request
  session.result=null
  session.finished=''
  error.value=''
  try {
    const module=classifyArchive(source.normalize('NFKC'))
    let refs=module==='habit_checkin' ? await archiveReferences() : {}
    if(request.signal.aborted || scope.value!==owner) return
    const output=localArchiveResult(source,now,refs.habits) ?? await parseArchiveInput(source,{signal:request.signal})
    if(request.signal.aborted || scope.value!==owner) return
    if (module==='wanxiang_social') {
      const proposed=validateArchiveResult(output,source,{now})
      refs=await archiveReferences(proposed.fields.people??[],{includeHabits:false})
    }
    if(request.signal.aborted || scope.value!==owner) return
    session.parsedSource=source
    session.parsedDay=localDate(now)
    session.result=validateArchiveResult(output,source,{...refs,now})
  } catch(cause) {
    if(!request.signal.aborted) error.value=cause.message
  } finally {
    if(current.value===request) current.value=null
  }
}

function changeModule(module) {
  const source=session.parsedSource
  const old=edit.value
  const fields=Object.fromEntries(archiveSchemas[module].fields.map(key=>[key,old.fields[key]??null]))
  if(module==='wanxiang_essay') fields.content=source
  if(module==='task'&&!fields.title) fields.title=old.fields.habit_name||old.fields.name||null
  if(module==='habit_checkin'&&!fields.check_date) fields.check_date=session.parsedDay
  edit.value={module,fields,sub_category:null,warnings:[],hardErrors:[],source_summary:old.source_summary,planned:old.planned}
  void router.replace({name:'smart-entry-edit',params:{module}})
}

async function applyEdit() {
  error.value=''
  const draft=edit.value
  const owner=scope.value
  if(!draft || busy.value) return
  editingBusy.value=true
  try {
    const before=session.result
    const missing=archiveSchemas[draft.module].required.filter(field=>{
      const value=draft.fields[field]
      return !value || Array.isArray(value)&&!value.length || typeof value==='string'&&!value.trim()
    })
    draft.warnings=draft.warnings.filter(issue=>issue.field==='module' ||
      JSON.stringify(draft.fields[issue.field])===JSON.stringify(before.fields[issue.field]))
    if (draft.module==='habit_checkin') {
      const references=await archiveReferences()
      draft.habit=matchArchiveHabit(draft.fields.habit_name??'',references.habits)
      if(!draft.habit) {
        missing.push('habit_name')
        draft.warnings=draft.warnings.filter(issue=>issue.field!=='habit_name')
        draft.warnings.push({field:'habit_name',message:'未找到该习惯，请先创建习惯，或改为随笔／待办。'})
      }
    }
    if (draft.module==='wanxiang_travel'&&draft.fields.expenses?.some(row=>!row.item?.trim() || !Number.isFinite(row.amount))) {
      missing.push('expenses')
      draft.warnings.push({field:'expenses',message:'请补齐花费名称和金额。'})
    }
    for(const field of new Set(missing)) {
      if(!draft.warnings.some(issue=>issue.field===field)) draft.warnings.push({field,message:'请补充或核对该字段。'})
    }
    if(owner===scope.value && parsedScope.value) session.result={...draft,hardErrors:[...new Set(missing)]}
    finishEditing()
  } catch(cause) { error.value=cause.message }
  finally { editingBusy.value=false }
}

async function save() {
  if (!archiveReady.value || !parsedScope.value || busy.value || !session.result || session.result.hardErrors.length || edit.value) return
  archiveSaving.value=true
  error.value=''
  const owner=scope.value
  const draft=session.result
  const assertScope=()=>{
    if(!owner || owner!==scope.value) throw new Error('当前档案已切换，请重新解析。')
  }
  try {
    await insertReviewedArchive(draft,session.parsedSource,{assertScope,parsedDay:session.parsedDay})
    if(owner!==scope.value) return
    const scheduled=draft.module==='task' && draft.fields.plan_date && draft.fields.remind_time
    resetArchiveSession(owner)
    session.finished=`已归档到${archiveSchemas[draft.module].label}${scheduled?' · 已设置提醒':''}`
  } catch(cause) { error.value=cause.message }
  finally { archiveSaving.value=false }
}

function useNewHabit(habit) {
  createHabitOpen.value=false
  const draft=habitDraft.value
  if(!parsedScope.value || draft?.module!=='habit_checkin') return
  draft.habit=habit
  draft.fields.habit_name=habit.title
  draft.warnings=draft.warnings.filter(issue=>issue.field!=='habit_name')
  draft.hardErrors=draft.hardErrors.filter(field=>field!=='habit_name')
}
</script>

<template>
  <div class="grid gap-4">
    <PageHeader :eyebrow-icon="Sparkles" eyebrow-text="智能归档" :title="route.meta.title"
      :subtitle="edit ? '核对识别结果，再确认存入。' : '写几句或说一段，整理成待办、打卡和生活记录。'"
      :show-back="!isNativeApp() && Boolean(route.meta.backTo)" shared-back
      :back-to="route.meta.backTo" back-label="智能拾录">
      <template v-if="!edit" #actions><RouterLink :to="{name:'smart-entry-model'}" class="btn btn-quiet">模型管理</RouterLink></template>
    </PageHeader>
    <p v-if="session.finished" class="panel p-4" role="status">{{ session.finished }}</p>
    <form v-if="!edit" class="panel grid gap-3 p-5" aria-label="拾录输入" @submit.prevent="parse">
        <p v-if="model.initialized && model.supported && model.status==='idle'" class="muted">请先下载模型，才能使用智能拾录。</p>
        <p v-else-if="model.status==='damaged'" class="status-error" role="status">模型文件损坏，请前往模型管理重新下载或删除。</p>
        <p v-else-if="model.initialized && !model.supported" class="muted">本机推理运行时不可用。</p>
        <label class="field">原始记录
          <textarea v-model="session.source" :maxlength="archiveSourceLimit" rows="5" :disabled="!archiveReady"
            :readonly="Boolean(current || session.result || busy || voice.recording.value)"
            placeholder="例如：明天下午三点提醒我复习高数" />
        </label>
        <div class="flex flex-wrap items-center gap-2">
          <span :title="voiceHint" :tabindex="voice.denied.value ? 0 : undefined">
            <button class="btn btn-quiet select-none touch-none" type="button" :disabled="inputLocked || !voice.available.value || voice.denied.value"
              :aria-label="voiceHint" :aria-pressed="voice.recording.value"
              @pointerdown="holdVoice" @pointerup="releaseVoice" @pointercancel="releaseVoice"
              @lostpointercapture="releaseVoice" @contextmenu.prevent
              @keydown.space.prevent="!$event.repeat && voice.start()" @keyup.space.prevent="voice.stop()"
              @keydown.enter.prevent="!$event.repeat && voice.start()" @keyup.enter.prevent="voice.stop()"
              @blur="voice.stop()">
              <MicOff v-if="voice.denied.value" :size="18" aria-hidden="true" />
              <Mic v-else :size="18" aria-hidden="true" />
              {{ voice.recording.value?'松开结束':'按住说话' }}
            </button>
          </span>
          <button class="btn btn-primary" :disabled="inputLocked || !session.source.trim() || voice.recording.value"
            type="submit">{{ current?'正在解析…':'发送解析' }}</button>
          <button v-if="current" class="btn btn-quiet" type="button" @click="cancel">取消解析</button>
        </div>
        <p v-if="voice.voiceModel.busy.value" class="muted text-sm" role="status">正在准备离线语音包，可在模型管理查看进度。</p>
        <p v-else-if="voice.starting.value" class="muted text-sm" role="status">正在准备麦克风…</p>
        <p v-else-if="voice.error.value" class="muted text-sm" role="status">{{ voice.error.value }}</p>
        <p v-else-if="voice.denied.value" class="muted text-sm">请在系统应用权限中开启麦克风。</p>
    </form>
      <section v-if="archiveReady && session.result && parsedScope" class="panel grid gap-4 p-5" aria-labelledby="archive-review">
        <h2 id="archive-review">{{ edit?'修改内容':'确认归档' }} · {{ archiveSchemas[(edit || session.result).module].label }}</h2>
        <label v-if="edit" class="field">归档模块
          <select :value="edit.module" @change="changeModule($event.target.value)">
            <option v-for="(schema,module) in archiveSchemas" :key="module" :value="module">{{ schema.label }}</option>
          </select>
        </label>
        <p v-else-if="session.result.sub_category" class="muted text-sm">
          {{ {plan:'行程规划',expense:'花费',prep_item:'行前准备',hotel:'住宿',food:'餐饮',ticket:'门票',shopping:'购物',
            meal:'聚餐',meetup:'见面',run:'跑步',ride:'骑行',swim:'游泳',gym:'健身',other:'其他运动'}[session.result.sub_category] }}
        </p>
        <label v-if="edit" class="flex items-center gap-2"><input v-model="edit.planned" type="checkbox" />计划记录</label>
        <p v-else-if="session.result.planned" class="muted text-sm">计划记录</p>
        <ArchiveReviewFields :draft="edit || session.result" :warnings="issues" :editing="Boolean(edit)" />
        <figure v-if="!edit" class="grid gap-1">
          <figcaption class="muted text-sm">原文摘要</figcaption>
          <blockquote class="whitespace-pre-wrap break-words">{{ session.result.source_summary }}</blockquote>
        </figure>
        <ul v-if="!edit && issues.some(issue=>!archiveSchemas[session.result.module].fields.includes(issue.field))"
          class="warning-list grid gap-1 rounded-lg border p-3 text-sm">
          <li v-for="issue in issues.filter(issue=>!archiveSchemas[session.result.module].fields.includes(issue.field))" :key="issue.message">
            {{ issue.message }}
          </li>
        </ul>
        <button v-if="canCreateHabit" class="btn btn-quiet justify-self-start" type="button" :disabled="busy" @click="createHabitOpen=true">新建习惯</button>
        <div v-if="edit" class="flex flex-wrap gap-2">
          <button class="btn btn-primary" :disabled="busy" @click="applyEdit">应用修改</button>
          <button class="btn btn-quiet" :disabled="busy" @click="finishEditing">返回预览</button>
        </div>
        <div v-else class="flex flex-wrap gap-2">
          <button class="btn btn-primary" :disabled="busy || session.result.hardErrors.length" @click="save">
            {{ busy?'正在存入…':'确认存入' }}
          </button>
          <button class="btn btn-quiet" :disabled="busy" @click="beginEditing">修改内容</button>
          <button class="btn btn-quiet" :disabled="busy" @click="cancel">取消</button>
        </div>
      </section>
    <HabitEditor v-if="createHabitOpen && parsedScope" :initial-title="habitDraft?.fields.habit_name ?? ''"
      @saved="useNewHabit" @close="createHabitOpen=false" />
    <p v-if="error" class="status-error" role="alert">{{ error }}</p>
    <footer class="panel grid gap-2 px-4 py-3" aria-label="模型状态">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="muted text-sm" role="status">模型状态 · {{ model.initialized ? model.supported ? statusLabel : '运行时不可用' : '正在读取' }}</span>
        <button v-if="model.status==='downloading'" class="btn btn-quiet" type="button" @click="manager.pause">暂停</button>
      </div>
      <div v-if="['downloading','paused','verifying'].includes(model.status)" class="grid gap-1">
        <progress class="w-full" :aria-label="model.status==='verifying'?'模型校验进度':'模型下载进度'" max="1" :value="model.progress" />
        <span class="muted text-sm">{{ (model.progress*100).toFixed(1) }}%</span>
      </div>
      <p v-if="model.error" class="muted text-sm">{{ model.error }}</p>
    </footer>
  </div>
</template>

<style scoped>
.warning-list { border-color: #b36f26; }
</style>
