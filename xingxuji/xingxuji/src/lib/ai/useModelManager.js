import { computed, reactive } from 'vue'
import { localArchiveBuild } from './archiveBuild.js'
import { modelPlatform } from './modelPlatform.js'
import { appStore } from '../../stores/appStore.js'

const platformId = () => appStore.platform.desktop ? 'desktop' : appStore.platform.mobileOS
const preference = 'xingxuji:model-download'
const selectionKey = 'xingxuji:selected-model'
const entries = reactive({})
const selectedEntry = () => entries[state.selectedId]
const state = reactive({
  initialized:false, supported:false, models:[], selectedId:'', busy:false, initializationError:'',
  get model() { return selectedEntry()?.model },
  get installed() { return selectedEntry()?.installed ?? false },
  get hasPartial() { return selectedEntry()?.hasPartial ?? false },
  get status() { return selectedEntry()?.status ?? 'idle' },
  get hash() { return selectedEntry()?.hash ?? 'unknown' },
  get progress() { return selectedEntry()?.progress ?? 0 },
  get error() { return this.initializationError || selectedEntry()?.error || '' },
})
const labels = {idle:'未下载模型',downloading:'下载中',paused:'下载已暂停',verifying:'校验中，请稍候',ready:'模型就绪',damaged:'模型损坏'}
let platform, filesRoot, initialization, request

const modelPath = (model,suffix='') => `${filesRoot}/${model.id}.gguf${suffix}`
const remove = async path => { if(await platform.info(path)) await platform.remove(path) }
const marker = model => `${model.sha256}:${model.file_size_bytes}`
const jobKey = model => `${preference}:${model.id}`
function remember(model,status) {
  localStorage.setItem(jobKey(model),JSON.stringify({
    id:model.id,sha256:model.sha256,paused:status==='paused',damaged:status==='damaged',
  }))
  if (readPreference(preference)?.id===model.id) localStorage.removeItem(preference)
}

function readPreference(key) {
  try { return JSON.parse(localStorage.getItem(key)??'null') }
  catch { return null }
}

function previousState(model) {
  const job=readPreference(jobKey(model))??readPreference(preference)
  return job?.id===model.id&&job.sha256===model.sha256?job:null
}

function clearJob(model) {
  localStorage.removeItem(jobKey(model))
  if (readPreference(preference)?.id===model.id) localStorage.removeItem(preference)
}

function selectModel(id) {
  if (!state.busy && Object.hasOwn(entries,id)) {
    state.selectedId=id
    localStorage.setItem(selectionKey,id)
  }
}

async function getManifest() {
  const url=new URL(import.meta.env.BASE_URL+'model-manifest.json',location.href)
  const response=await fetch(url,{signal:AbortSignal.timeout(10000),credentials:'omit',cache:'no-cache'})
  if (!response.ok) throw new Error('无法读取模型清单。')
  const {models}=await response.json()
  if (!Array.isArray(models) || !models.length ||
      new Set(models.map(model=>model?.id)).size!==models.length || models.some(model=>
        !model || !/^qwen(?:25|3|35)-[a-z0-9-]+$/.test(model.id) || !model.display_name ||
        !/^[0-9a-f]{64}$/.test(model.sha256) || !Number.isSafeInteger(model.file_size_bytes) ||
        model.file_size_bytes<=0 || !/^https:\/\/huggingface\.co\/(Qwen|unsloth)\//.test(model.download_url))) {
    throw new Error('模型清单无效。')
  }
  const supported=models.filter(model=>model.platforms.includes(platformId()))
  if (!supported.length) throw new Error('本机暂无兼容模型。')
  return supported
}

async function inspect(model) {
  const [file,partial]=await Promise.all([platform.info(modelPath(model)),platform.info(modelPath(model,'.part'))])
  const row={model,installed:Boolean(file),hasPartial:Boolean(partial),status:'idle',hash:'unknown',progress:0,error:''}
  if (file?.size===model.file_size_bytes &&
      await platform.readText(modelPath(model,'.verified')).catch(()=>null)===marker(model)) {
    return {...row,status:'ready',hash:'valid',progress:1}
  }
  const job=previousState(model)
  if ((partial || job?.paused) && job && !job.damaged && (partial?.size??0)<=model.file_size_bytes) {
    return {...row,status:'paused',progress:(partial?.size??0)/model.file_size_bytes}
  }
  if (file || job?.damaged) return {...row,status:'damaged',hash:'invalid'}
  return row
}

async function initialize() {
  if (!localArchiveBuild || state.initialized) return
  if (initialization) return initialization
  initialization=(async()=>{
    state.initializationError=''
    try {
      platform=await modelPlatform()
      const capacity=await platform.capacity()
      state.supported=capacity.supported
      if (!capacity.supported) {
        state.initialized=true
        return
      }
      filesRoot=capacity.directory.replace(/[\\/]$/,'')
      const models=await getManifest()
      const rows=await Promise.all(models.map(inspect))
      for(const row of rows) entries[row.model.id]=row
      state.models=models
      const saved=localStorage.getItem(selectionKey)
      state.selectedId=Object.hasOwn(entries,saved)?saved:
        rows.find(row=>row.status==='paused')?.model.id ??
        rows.find(row=>row.status==='ready')?.model.id ??
        (platformId()==='android' ? models[0] : models.at(-1)).id
      state.initialized=true
      if(state.status==='paused' && !previousState(state.model)?.paused) void resume()
    } catch(cause) {
      state.initializationError=cause.message||'无法读取模型状态。'
    } finally {
      initialization=null
    }
  })()
  return initialization
}

async function streamModel(row,signal) {
  const {model}=row
  return platform.download(model,modelPath(model,'.part'),signal,size=>{
    row.hasPartial=size>0
    row.progress=Math.min(1,size/model.file_size_bytes)
  })
}

async function transfer(fromPartial) {
  if(state.busy||!state.supported||!state.model||state.status==='ready') return
  const row=selectedEntry()
  const prior=row.status
  const model=row.model
  const task=new AbortController()
  request=task
  state.busy=true
  Object.assign(row,{status:'downloading',error:''})
  try {
    const size=fromPartial?(await platform.info(modelPath(model,'.part')))?.size??0:0
    if(size>model.file_size_bytes) throw new Error('下载缓存大小无效，请删除后重新下载。')
    const capacity=await platform.capacity()
    if(size!==model.file_size_bytes && capacity.freeBytes<Math.ceil(model.file_size_bytes*1.2)-size) {
      throw new Error('剩余空间不足，需要预留模型文件大小的 1.2 倍。')
    }
    task.signal.throwIfAborted()
    if(!fromPartial) {
      await remove(modelPath(model,'.part'))
      row.hasPartial=false
    }
    row.progress=size/model.file_size_bytes
    remember(model,'downloading')
    const digest=await streamModel(row,task.signal)
    task.signal.throwIfAborted()
    row.status='verifying'
    const partial=modelPath(model,'.part')
    if(digest!==model.sha256 || (await platform.info(partial))?.size!==model.file_size_bytes) {
      await remove(partial)
      Object.assign(row,{hasPartial:false,hash:'invalid',status:'damaged',progress:0,error:'模型文件校验失败，请重新下载。'})
      remember(model,'damaged')
      return
    }
    await remove(modelPath(model,'.verified'))
    await remove(modelPath(model))
    row.installed=false
    await platform.rename(partial,modelPath(model))
    row.installed=true
    row.hasPartial=false
    await platform.writeText(modelPath(model,'.verified'),marker(model))
    clearJob(model)
    Object.assign(row,{status:'ready',hash:'valid',progress:1})
  } catch(cause) {
    const paused=task.signal.aborted||row.hasPartial||prior==='paused'
    row.status=paused?'paused':row.installed||prior==='damaged'?'damaged':'idle'
    if(paused) remember(model,'paused')
    row.error=task.signal.aborted?'':cause instanceof TypeError?'暂时无法连接模型下载源，请检查网络后重试。':
      (typeof cause==='string'?cause:cause.message)||'模型下载失败。'
  } finally {
    request=null
    state.busy=false
  }
}

const download=()=>transfer(false)
const resume=()=>transfer(true)
const pause=()=>request?.abort()

async function verify() {
  if(state.busy||!state.installed||!state.model) return
  const row=selectedEntry()
  const model=row.model
  state.busy=true
  Object.assign(row,{status:'verifying',progress:0,error:''})
  try {
    await remove(modelPath(model,'.verified'))
    const digest=await platform.hash(model,size=>{ row.progress=Math.min(1,size/model.file_size_bytes) })
    if(digest!==model.sha256) throw new Error('模型文件损坏，请重新下载。')
    await platform.writeText(modelPath(model,'.verified'),marker(model))
    Object.assign(row,{status:'ready',hash:'valid',progress:1})
    if(!row.hasPartial) clearJob(model)
  } catch(cause) {
    Object.assign(row,{status:'damaged',hash:'invalid',error:(typeof cause==='string'?cause:cause.message)||'模型文件校验失败。'})
    remember(model,'damaged')
  } finally { state.busy=false }
}

async function deleteModel() {
  if (state.busy||!state.model) return
  const row=selectedEntry()
  const model=row.model
  state.busy=true
  try {
    for(const suffix of ['.verified','.part','']) await remove(modelPath(model,suffix))
    clearJob(model)
    Object.assign(row,{installed:false,hasPartial:false,status:'idle',hash:'unknown',progress:0,error:''})
  } catch(cause) {
    Object.assign(row,await inspect(model))
    row.error=cause.message||'无法删除模型。'
  } finally { state.busy=false }
}

export function getModelPath() {
  return state.status==='ready' ? modelPath(state.model) : null
}

export const getReadyModelId = () => state.status==='ready' ? state.selectedId : null

export function useModelManager() {
  return {
    state, statusLabel:computed(()=>labels[state.status]), ready:computed(()=>state.status==='ready'),
    initialize, selectModel, download, pause, resume, verify, deleteModel,
  }
}
