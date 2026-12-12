import { registerPlugin } from '@capacitor/core'
import { appStore } from '../../stores/appStore.js'
import { invoke } from '@tauri-apps/api/core'
import { localDate } from '../dates.js'
import { archiveChatPrompt, archiveMaxTokens, archiveSourceLimit, cleanArchiveCompletion } from './archivePrompt.js'
import { getModelPath, getReadyModelId } from './useModelManager.js'
import { localArchiveBuild } from './archiveBuild.js'

const llama = registerPlugin('LlamaCpp')
const archiveEngine = registerPlugin('ArchiveEngine')
const contextId = 64171
let model
let localRun
let idle
let releasing

const modelPrompt = (source, qwen35) => archiveChatPrompt(source,localDate(),qwen35)

export async function releaseArchiveModel() {
  clearTimeout(idle)
  if (localRun) throw new Error('请先停止解析，再更换模型。')
  if (appStore.platform.mobileOS === 'android') return archiveEngine.release()
  if (releasing) return releasing
  if (!model) return
  releasing=llama.releaseContext({contextId}).then(()=>{model=null}).finally(()=>{releasing=null})
  return releasing
}

async function parseOnMobile(source, signal) {
  const path = getModelPath()
  if (!path) throw new Error('请先下载并校验模型。')
  if (localRun) throw new Error('上一条解析尚未结束，请稍候。')
  if (releasing || model && model !== path) await releaseArchiveModel()
  if (localRun || path!==getModelPath()) throw new Error('模型状态已变化，请重试。')
  clearTimeout(idle)
  localRun = true
  let runningCompletion = false
  function stop() { if (runningCompletion) void llama.stopCompletion({contextId}).catch(()=>{}) }
  signal?.addEventListener('abort',stop,{once:true})
  try {
    if (!model) {
      await llama.initContext({contextId,params:{
        model:decodeURI(new URL(path).pathname),n_ctx:2048,n_gpu_layers:appStore.platform.mobileOS==='ios'?99:0,n_threads:4,use_mmap:true,
      }})
      model = path
    }
    signal?.throwIfAborted()
    runningCompletion = true
    const result = await llama.completion({contextId,params:{
      prompt:modelPrompt(source,false),enable_thinking:false,temperature:0.1,top_p:0.9,n_predict:archiveMaxTokens,stop:['<|im_end|>','<|im_start|>'],
    }})
    signal?.throwIfAborted()
    return result.text
  } catch (cause) {
    if (signal?.aborted) throw cause
    throw new Error('模型加载或解析失败，AI 解析暂不可用，你仍可手动记录。')
  } finally {
    runningCompletion = false
    signal?.removeEventListener('abort',stop)
    localRun = false
    idle = setTimeout(()=>void releaseArchiveModel().catch(()=>{}),4.5*60*1000)
  }
}

async function parseOnDesktop(source, signal) {
  const modelId=getReadyModelId()
  if (!modelId) throw new Error('请先下载并校验模型。')
  if (localRun) throw new Error('上一条解析尚未结束，请稍候。')
  localRun=true
  const stop=()=>void invoke('smart_entry_cancel').catch(()=>{})
  signal?.addEventListener('abort',stop,{once:true})
  try {
    const output=await invoke('smart_entry_parse',{modelId,prompt:modelPrompt(source,true),enableThinking:false})
    signal?.throwIfAborted()
    return cleanArchiveCompletion(output)
  } catch(cause) {
    signal?.throwIfAborted()
    throw new Error(typeof cause==='string'?cause:'本机模型解析失败。')
  } finally {
    localRun=false
    signal?.removeEventListener('abort',stop)
  }
}

export async function parseArchiveInput(input, { signal } = {}) {
  const source = input.trim()
  if (!source || [...source].length > archiveSourceLimit) throw new Error(`请输入 1–${archiveSourceLimit} 字原始记录。`)
  signal?.throwIfAborted()
  if(!localArchiveBuild) throw new Error('当前版本不包含本机推理运行时。')
  if(appStore.platform.mobileOS==='android') {
    const modelId=getReadyModelId()
    if (!modelId) throw new Error('请先下载并校验模型。')
    if (localRun) throw new Error('上一条解析尚未结束，请稍候。')
    localRun=true
    const stop=()=>void archiveEngine.cancel().catch(()=>{})
    signal?.addEventListener('abort',stop,{once:true})
    try {
      const result=await archiveEngine.parse({modelId,prompt:modelPrompt(source,true),enable_thinking:false})
      signal?.throwIfAborted()
      return cleanArchiveCompletion(result.text)
    } finally {
      signal?.removeEventListener('abort',stop)
      localRun=false
    }
  }
  return appStore.platform.desktop ? parseOnDesktop(source,signal) : parseOnMobile(source,signal)
}
