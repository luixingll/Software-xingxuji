import { Capacitor, registerPlugin } from '@capacitor/core'
import { Filesystem, Encoding } from '@capacitor/filesystem'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { appStore } from '../../stores/appStore.js'

const device = registerPlugin('ModelDevice')

async function trackDownload(platform, model, path, signal, progress, start, pause) {
  signal.throwIfAborted()
  const pending = start(model.id)
  const abort = () => void pause().catch(()=>{})
  signal.addEventListener('abort',abort,{once:true})
  if (signal.aborted) abort()
  let active = true
  let polling = false
  const timer = setInterval(async () => {
    if (polling) return
    polling = true
    try {
      const file = await platform.info(path)
      if (active && file) progress(file.size)
    } catch {} finally { polling = false }
  },500)
  try { return await pending }
  finally {
    active = false
    clearInterval(timer)
    signal.removeEventListener('abort',abort)
    const file = await platform.info(path).catch(()=>null)
    if (file) progress(file.size)
  }
}

const mobile = {
  download(model,path,signal,progress) {
    return trackDownload(mobile,model,path,signal,progress,
      async modelId => (await device.downloadModel({modelId})).sha256,
      () => device.pauseModel())
  },
  async hash(model, progress) {
    const subscription = await device.addListener('modelHashProgress',event=>{
      if(event.modelId===model.id) progress(event.bytes)
    })
    try { return (await device.hashModel({modelId:model.id})).sha256 }
    finally { await subscription.remove() }
  },
  capacity: () => Capacitor.isPluginAvailable(Capacitor.getPlatform()==='android' ? 'ArchiveEngine' : 'LlamaCpp') && Capacitor.isPluginAvailable('ModelDevice')
    ? device.capacity() : {supported:false},
  info: path => Filesystem.stat({path}).catch(cause => {
    if (/not exist|not found|FNF|OS-PLUG-FILE-0008/i.test(cause.message ?? '')) return null
    throw cause
  }),
  remove: path => Filesystem.deleteFile({path}),
  rename: (from,to) => Filesystem.rename({from,to}),
  readText: async path => (await Filesystem.readFile({path,encoding:Encoding.UTF8})).data,
  writeText: (path,data) => Filesystem.writeFile({path,data,encoding:Encoding.UTF8}),
}

async function desktopFiles() {
  const fs = await import('@tauri-apps/plugin-fs')
  const desktop = {
    capacity: () => invoke('smart_entry_capacity'),
    info: async path => await fs.exists(path) ? fs.stat(path) : null,
    remove: fs.remove,
    rename: fs.rename,
    readText: async path => new TextDecoder().decode(await fs.readFile(path)),
    writeText: (path,text) => fs.writeFile(path,new TextEncoder().encode(text)),
    download(model,path,signal,progress) {
      return trackDownload(desktop,model,path,signal,progress,
        modelId => invoke('smart_entry_model_download',{modelId}),
        () => invoke('smart_entry_model_pause'))
    },
    async hash(model,progress) {
      const unlisten = await listen('smart-entry-model-hash',({payload})=>{
        if(payload.modelId===model.id) progress(payload.bytes)
      })
      try { return await invoke('smart_entry_model_hash',{modelId:model.id}) }
      finally { unlisten() }
    },
  }
  return desktop
}

export const modelPlatform = () => appStore.platform.desktop ? desktopFiles() : Promise.resolve(mobile)
