import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'
import { appStore } from '../../stores/appStore.js'
import { androidVoice, useVoiceModel } from './useVoiceModel.js'

const language='zh-CN'

export function useArchiveVoice(onTranscript, archiveReady) {
  const available=ref(false)
  const denied=ref(false)
  const recording=ref(false)
  const partial=ref('')
  const starting=ref(false)
  const finishing=ref(false)
  let microphoneGranted=false
  const error=ref('')
  const voiceModel=useVoiceModel()
  let plugin, Recognition, resumeListener, windows=false, session, disposed=false
  const android=appStore.platform.mobileOS==='android'
  const nativeOptions={language,preferLegacyRecognizer:appStore.platform.mobileOS==='ios',useOnDeviceRecognition:true}

  function prepareEngine() {
    if (!android || !voiceModel.available || disposed || document.hidden || session ||
        !archiveReady.value || denied.value || voiceModel.state.phase!=='ready') return
    // Loading weights never starts recording or prompts for microphone access.
    void androidVoice.prepare().catch(()=>{})
  }
  watch([archiveReady,()=>voiceModel.state.phase],prepareEngine,{flush:'post'})

  async function prepare() {
    try {
      if(android && Capacitor.isPluginAvailable('OfflineVoice')) {
        available.value=true
        const permissions=await androidVoice.checkPermissions().catch(()=>null)
        if(!disposed && permissions) {
          microphoneGranted=permissions.microphone==='granted'
          denied.value=permissions.microphone==='denied'
          prepareEngine()
        }
      } else if(appStore.platform.native) {
        const { SpeechRecognition }=await import('@capgo/capacitor-speech-recognition')
        const permissions=await SpeechRecognition.checkPermissions()
        const local=await SpeechRecognition.isOnDeviceRecognitionAvailable(nativeOptions)
        if(disposed) return
        plugin=SpeechRecognition
        denied.value=permissions.speechRecognition==='denied'
        available.value=local.available
      } else if(appStore.platform.desktop) {
        const browser=globalThis.SpeechRecognition??globalThis.webkitSpeechRecognition
        const supported=typeof browser?.available==='function'&&'processLocally' in browser.prototype
        const state=supported?await browser.available({langs:[language],processLocally:true}).catch(()=>null):null
        if(disposed) return
        if(state==='available') Recognition=browser
        else windows=await invoke('smart_entry_voice_available').catch(()=>false)
        available.value=Boolean(Recognition||windows)
      }
    } catch { available.value=false }
  }

  async function startAndroid(run) {
    try {
      if (!microphoneGranted) {
        const permission=await androidVoice.requestPermissions()
        microphoneGranted=permission.microphone==='granted'
        if (session!==run||run.stopping) return
        if (!microphoneGranted) {
          denied.value=permission.microphone==='denied'
          error.value='麦克风权限未开启'
          return
        }
      }
      await Promise.all([
        ['voiceStarted',()=>{if(session===run) starting.value=false}],
        ['voicePartial',({text})=>{if(session===run && text) partial.value=text}],
      ].map(async ([name,handler])=>{
        const subscription=await androidVoice.addListener(name,handler)
        if (session===run) run.handlers.push(subscription)
        else await subscription.remove()
      }))
      if(session!==run||run.stopping) return
      run.androidStarted=true
      const {text}=await androidVoice.start()
      if(session===run) run.text=text
    } catch(cause) {
      if(session===run) {
        microphoneGranted=false
        error.value=cause.message||'本机语音转写失败，请重试。'
      }
    } finally { finish(run) }
  }

  function finish(run,keep=true) {
    clearTimeout(run.timer)
    clearTimeout(run.stopTimer)
    for(const handler of run.handlers) void handler.remove().catch(()=>{})
    run.handlers=[]
    if(session!==run) return
    session=null
    finishing.value=false
    starting.value=false
    recording.value=false
    if(keep&&!disposed&&run.text.trim()) onTranscript(run.text.trim())
    else if(keep&&!disposed&&!error.value) error.value='没有听清，请再试一次或直接输入。'
  }

  async function startNative(run) {
    const permission=await plugin.requestPermissions()
    if(session!==run||run.stopping) return
    if(permission.speechRecognition!=='granted') {
      denied.value=permission.speechRecognition==='denied'
      error.value='麦克风权限未开启'
      finish(run,false)
      return
    }
    const handlers=await Promise.all([
      plugin.addListener('partialResults',({matches})=>{
        if(session===run&&matches?.[0]) partial.value=run.text=matches[0]
      }),
      plugin.addListener('listeningState',event=>{
        if(session===run&&(event.state==='stopped'||event.status==='stopped')) finish(run)
      }),
      plugin.addListener('error',event=>{
        if(session===run&&!run.text) error.value='离线语音转写失败，请再试一次或直接输入。'
      }),
    ])
    run.handlers=handlers
    if(session!==run||run.stopping) { finish(run,false); return }
    await plugin.start({...nativeOptions,partialResults:true,maxResults:1})
    if(session!==run && !session) await plugin.stop().catch(()=>{})
  }

  function startDesktop(run) {
    const browser=run.browser=new Recognition()
    browser.processLocally=true
    browser.lang=language
    browser.interimResults=true
    browser.onresult=event=>{
      if(session!==run) return
      partial.value=run.text=Array.from(event.results,item=>item[0].transcript).join('')
    }
    browser.onerror=event=>{
      if(session!==run) return
      denied.value=['not-allowed','service-not-allowed'].includes(event.error)
      error.value=denied.value?'麦克风权限未开启':'离线语音转写失败，请再试一次或直接输入。'
      finish(run)
    }
    browser.onend=()=>finish(run)
    browser.start()
  }

  async function startWindows(run) {
    try { run.text=await invoke('smart_entry_voice_start') }
    catch(cause) {
      if(session!==run) return
      const detail=typeof cause==='string'?cause:'离线语音转写失败，请直接输入。'
      denied.value=detail.includes('麦克风权限未开启')
      error.value=detail
    } finally { finish(run) }
  }

  async function start() {
    if(session) return
    if(!available.value||denied.value||disposed) return
    error.value=''
    if(voiceModel.available && voiceModel.state.phase!=='ready') {
      if(!voiceModel.busy.value) {
        await voiceModel.download()
        if(!disposed) error.value=voiceModel.state.error || '语音包已就绪，再长按一次开始录音。'
      }
      return
    }
    partial.value=''
    const run={text:'',handlers:[]}
    session=run
    recording.value=true
    starting.value=android
    try {
      if(android && Capacitor.isPluginAvailable('OfflineVoice')) await startAndroid(run)
      else if(plugin) await startNative(run)
      else if(windows) void startWindows(run)
      else startDesktop(run)
      if(session===run && !android) run.timer=setTimeout(()=>void stop(),60_000)
    } catch {
      if(session!==run) return
      error.value='无法启动离线语音识别，请直接输入。'
      finish(run,false)
    }
  }

  async function stop(keep=true) {
    const run=session
    if(!run) return
    run.stopping=true
    finishing.value=keep
    clearTimeout(run.timer)
    if(!keep) finish(run,false)
    try {
      if(android && Capacitor.isPluginAvailable('OfflineVoice')) await androidVoice.stop({cancel:!keep})
      else if(plugin) await plugin.stop()
      else if(windows) await invoke('smart_entry_voice_stop')
      else if(keep) run.browser?.stop()
      else run.browser?.abort()
    } catch {}
    if(session===run && !(android && run.androidStarted)) {
      clearTimeout(run.stopTimer)
      run.stopTimer=setTimeout(()=>finish(run),750)
    }
  }

  function refreshPermissions() {
    if (document.hidden) void stop(false)
    else if (!session) void prepare()
  }
  onMounted(()=>{
    void prepare()
    document.addEventListener('visibilitychange',refreshPermissions)
    if(appStore.platform.native) void App.addListener('resume',()=>{if(!session) void prepare()}).then(async listener=>{
      if(disposed) await listener.remove()
      else resumeListener=listener
    }).catch(()=>{})
  })
  onBeforeUnmount(()=>{
    disposed=true
    if(android && voiceModel.available) void androidVoice.unload().catch(()=>{})
    document.removeEventListener('visibilitychange',refreshPermissions)
    if(resumeListener) void resumeListener.remove().catch(()=>{})
    void stop(false)
  })
  return {partial,finishing,available,denied,recording,starting,error,voiceModel,start,stop}
}
