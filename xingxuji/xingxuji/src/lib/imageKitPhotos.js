import { computed, ref, watch } from 'vue'
import { appStore } from '../stores/appStore.js'
import { activeArchiveId } from '../repository/local/activeArchive.ts'
import { archiveCloudSession, cloudAuthAvailable, cloudBound, cloudUser, supabase } from './supabase.js'
import { archiveProfileBinding } from '../repository/local/sync.ts'
import { imageKitPhotoId, newImageKitPhotoId } from './imageKitIdentity.js'
import { clearImageKitPhotoCache, imageKitCacheKey, imageKitStorage, readImageKitCache, writeImageKitCache } from './imageKitStorage.js'
import { cloudErrorCategory, requestWithTimeout } from '../utils/requestWithTimeout.js'
import { nativeActive } from '../utils/nativeLifecycle.js'
import { compressImage } from './compressImage.js'

const storagePrefix = 'xingxuji:imagekit-mode:'
const mimeTypes = ['image/jpeg','image/png','image/webp']
const modeVersion = ref(0)
const sharedChannel = typeof window !== 'undefined' && typeof BroadcastChannel === 'function'
  ? new BroadcastChannel('xingxuji-imagekit') : null
const inFlight = new Map()
const activeTransfers = new Map()
const native = appStore.platform.native || appStore.platform.desktop
export const imageKitUploadWarning = '图片上传失败，已加入待上传队列'
export const imageKitRenewWarning = '上传凭证已过期，自动重新获取凭证重试'
const accountScope = computed(() => native ? activeArchiveId.value : supabase ? cloudUser.value?.id ?? '' : '')
const preferences = computed(() => {
  modeVersion.value
  if (!accountScope.value || !cloudAuthAvailable) return null
  try { return JSON.parse(localStorage.getItem(storagePrefix + accountScope.value) ?? 'null') }
  catch { return null }
})
export const imageKitSettings = computed(() => {
  const owner = cloudUser.value?.id
  const stored = preferences.value
  if (!owner || !accountScope.value || !cloudAuthAvailable) return null
  const forced = imageKitRequired.value
  if (!forced && (stored?.owner !== owner || !stored.enabled)) return null
  return { owner, scope:accountScope.value, maxBytes:Math.max(500_000, stored?.maxBytes ?? 10_000_000) }
})
export const imageKitRequired = computed(() => Boolean(cloudUser.value && (supabase || (
  archiveProfileBinding.value?.profile === accountScope.value && archiveProfileBinding.value?.account === cloudUser.value.id))))
export const imageKitWifiOnly = computed(() => { modeVersion.value; return localStorage.getItem('xingxuji:imagekit-wifi') !== 'false' })
export const imageKitDataSaver = computed(() => { modeVersion.value; return localStorage.getItem('xingxuji:imagekit-save-data') === 'true' })
export const imageKitProgress = ref(null)
export const imageKitWaitingWifi = ref(false)
const auditResult = ref(null)
export const imageKitAuditIssues = computed(() =>
  auditResult.value && auditResult.value.scope === accountScope.value && auditResult.value.owner === cloudUser.value?.id ? auditResult.value.count : 0)

export function changeImageKitNetworkPreference(key,value) {
  if (!['wifi','save-data'].includes(key)) return
  localStorage.setItem('xingxuji:imagekit-'+key,String(value))
  modeVersion.value++
  notify()
}

function notify() {
  window.dispatchEvent(new Event('xingxuji:imagekit-change'))
  sharedChannel?.postMessage('changed')
}

async function identity() {
  if (supabase && cloudUser.value) return { client:supabase, owner:cloudUser.value.id, scope:accountScope.value }
  if (!native || !accountScope.value || !cloudAuthAvailable) throw new Error('请先登录云端账号。')
  const scope = accountScope.value
  if (!cloudUser.value) throw new Error('请先登录云端账号。')
  const { client, user } = await archiveCloudSession()
  if (user.id !== cloudUser.value?.id || scope !== accountScope.value) throw new Error('请重新登录云同步账号。')
  const { openArchiveDb } = await import('../repository/local/db.ts')
  const [binding] = await (await openArchiveDb()).select('SELECT account_id FROM sync_binding WHERE profile_id=?',[scope])
  if (binding && binding.account_id !== user.id) throw new Error('当前档案已绑定其他账号。')
  return { client, owner:user.id, scope }
}

const sameAccount = context => context.scope === accountScope.value && context.owner === cloudUser.value?.id

async function action(context, body) {
  const { client,owner,signal:transfer } = context
  transfer?.throwIfAborted()
  const { data,error } = await requestWithTimeout(signal => client.functions.invoke('imagekit-photos',{
    body:{ user_id:owner,...body,responseVersion:2 }, signal:transfer ? AbortSignal.any([signal,transfer]) : signal,
  }))
  transfer?.throwIfAborted()
  if (!error && data?.ok !== false) return data?.ok === true && Object.hasOwn(data,'data') ? data.data : data
  const response = error?.context
  const result = error ? await response?.json?.().catch(() => null) : data
  const code = cloudErrorCategory({ code:result?.error?.code,status:response?.status,message:error?.message })
  throw Object.assign(new Error(code === 'AUTH' ? '登录状态已失效，请重新登录后再同步' : '图床服务暂不可用，图片已保存本地，稍后自动补传'),{ status:response?.status,code })
}

async function cleanupIdentity(expected) {
  const context = await identity()
  if (expected && (context.owner !== expected.owner || context.scope !== expected.scope)) {
    throw new Error('当前档案已切换，请重新操作。')
  }
  return context
}

export async function requestImageKitCleanup(body, expected) {
  return action(await cleanupIdentity(expected),body)
}

export async function cancelImageKitDiscard(id, expected) {
  const context = await cleanupIdentity(expected)
  const key = context.scope+'/'+id
  await inFlight.get(key)?.catch(()=>{})
  if (!sameAccount(context)) return null
  const job = await imageKitStorage('queue','get',key)
  if (job?.operation !== 'delete' || job.owner !== context.owner) return null
  await imageKitStorage('queue','delete',key)
  return job
}

export async function changeImageKitMode(enabled) {
  const scope = accountScope.value
  const owner = cloudUser.value?.id
  if (!scope || !owner) throw new Error('登录后可上传至云端图床，当前图片仅保存本地')
  if (imageKitRequired.value) throw new Error('云同步需要图片在云端，其他设备才能看到')
  localStorage.setItem(storagePrefix+scope,JSON.stringify({ owner,enabled }))
  modeVersion.value++
  notify()
}

export function stopOptionalImageKitUploads() {
  const scope = accountScope.value
  const owner = cloudUser.value?.id
  if (!scope || !owner || preferences.value?.owner !== owner || !preferences.value.enabled) return
  localStorage.setItem(storagePrefix+scope,JSON.stringify({ ...preferences.value,enabled:false }))
  modeVersion.value++
  notify()
}

export async function prepareImageKitPhoto(file, config) {
  if (file.size > config.maxBytes) throw new Error('图片体积超出上限，请压缩后重新上传')
  const header = new Uint8Array(await file.slice(0,12).arrayBuffer())
  const matches = (offset, bytes) => bytes.every((byte,index)=>header[offset+index]===byte)
  const actual = matches(0,[0xff,0xd8,0xff]) ? 'image/jpeg'
    : matches(0,[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]) ? 'image/png'
    : matches(0,[0x52,0x49,0x46,0x46]) && matches(8,[0x57,0x45,0x42,0x50]) ? 'image/webp' : ''
  if (!actual) throw new Error('请选择 JPG、PNG 或 WebP 图片。')
  return compressImage(file.slice(0,file.size,actual),{ maxEdge:1600,maxBytes:Math.min(config.maxBytes,500_000) })
}

function uploadDirect(credentials, blob, onProgress, signal) {
  return new Promise((resolve,reject) => {
    signal?.throwIfAborted()
    const request = new XMLHttpRequest()
    request.open('POST','https://upload.imagekit.io/api/v2/files/upload')
    request.timeout = 60_000
    request.responseType = 'json'
    if (onProgress) request.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.min(99,Math.round(event.loaded / event.total * 100)))
    }
    request.onerror = request.ontimeout = request.onabort = () => reject(new Error(imageKitUploadWarning))
    request.onload = () => {
      if (request.status >= 200 && request.status < 300 && request.response?.fileId) resolve(request.response)
      else reject(Object.assign(new Error('ImageKit 上传失败。'),{
        status:request.status,
        expired:request.status === 401 || /(?:token|jwt|signature).{0,40}expir|expir.{0,40}(?:token|jwt|signature)/i.test(request.response?.message ?? ''),
      }))
    }
    const body = new FormData()
    for (const [key,value] of Object.entries(credentials.fields)) body.append(key,value)
    body.append('token',credentials.token)
    body.append('file',blob,credentials.fields.fileName)
    const abort = () => request.abort()
    signal?.addEventListener('abort',abort,{ once:true })
    request.onloadend = () => signal?.removeEventListener('abort',abort)
    request.send(body)
  })
}

async function uploadOne(context, job, onProgress, onNotice) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (job.fileId) {
      try { return await action(context,{ action:'finish',id:job.id,fileId:job.fileId }) }
      catch (error) { if (error.status !== 409) throw error }
    }
    const credentials = await action(context,{
      action:'sign',id:job.id,kind:job.kind,recordId:job.recordId,mime:job.blob.type,size:job.blob.size,
      recover:job.attempts > 0 || attempt > 0 || Boolean(job.fileId),
    })
    if (credentials.asset) return credentials.asset
    try {
      const result = await uploadDirect(credentials,job.blob,onProgress,context.signal)
      job = { ...job,fileId:result.fileId }
      if (job.key) await imageKitStorage('queue','put',job.source ? { ...job,blob:undefined } : job)
      return await action(context,{ action:'finish',id:job.id,fileId:result.fileId })
    } catch (error) {
      if (attempt || !(error.expired || error.status === 409)) throw error
      if (error.expired) onNotice?.(imageKitRenewWarning)
    }
  }
}

function executeJob(context, job, onProgress, onNotice) {
  if (inFlight.has(job.key)) return inFlight.get(job.key)
  const controller = new AbortController()
  context = { ...context,signal:controller.signal }
  activeTransfers.set(job.key,{controller,context,operation:job.operation})
  const execute = async () => {
    const current = await imageKitStorage('queue','get',job.key)
    if (!current) return null
    if (!sameAccount(context)) return null
    if (current.operation === 'attach' && native && !imageKitRequired.value) return null
    if (current.operation !== 'delete' && !imageKitSettings.value) return null
    const attempt = (current.attempts ?? 0) + 1
    await imageKitStorage('queue','put',{ ...current,attempts:attempt })
    try {
      if (current.operation === 'delete') {
        await action(context,{ action:'discard',id:current.id,fileId:current.fileId })
        await imageKitStorage('receipts','delete',job.key)
        await imageKitStorage('queue','delete',job.key)
        return null
      }
      if (current.operation === 'attach') {
        if (!native && await imageKitStorage('queue','getKey',context.scope+'/'+current.id)) {
          throw new Error('照片等待上传。')
        }
        const result = await action(context,{ action:'attach',id:current.id,caption:current.caption,artwork:current.artwork === true })
        if (!result.attached && native) throw new Error('记录等待云同步。')
        if (!result.attached) await action(context,{ action:'discard',id:current.id })
        if (result.attached && !native) {
          const key = context.scope+'/'+current.id
          const receipt = await imageKitStorage('receipts','get',key)
          if (receipt) await imageKitStorage('receipts','put',{ ...receipt,attached:true })
        }
        await imageKitStorage('queue','delete',job.key)
        return null
      }
      const photoFile = current.source ? await (await import('../repository/local/photoFiles.ts')).readPhotoSource(current.source,context.scope) : null
      if (current.source && !photoFile) throw new Error(imageKitUploadWarning)
      const asset = await uploadOne(context,{ ...current,attempts:attempt,blob:current.blob ?? photoFile },onProgress,onNotice)
      if (!sameAccount(context) || !imageKitSettings.value) return null
      if (current.operation === 'publish-avatar') {
        const marker = await imageKitStorage('receipts','get',context.scope+'/profile-avatar-current')
        if (marker?.id === current.id) {
          const { data,error } = await context.client.from('profiles')
            .update({ avatar_url:asset.url,avatar_file_id:asset.fileId }).eq('id',context.owner)
            .eq('updated_at',current.expectedVersion).select('id').maybeSingle()
          if (error) throw error
          if (!data) await action(context,{ action:'discard',id:current.id,fileId:asset.fileId })
        } else await action(context,{ action:'discard',id:current.id,fileId:asset.fileId })
        await imageKitStorage('queue','delete',job.key)
        return asset
      }
      const original = current.blob ?? photoFile
      if (original) {
        const cache = cacheLocation(asset.url,current.id,true,context.scope,context.owner)
        await writeImageKitCache(cache.key,cache.path,original,context.scope)
      }
      if (current.source) {
        const { photoBlob } = await import('../repository/local/photoFiles.ts')
        const thumbnail = sameAccount(context) && await photoBlob(current.kind,current.source.path,false)
        if (thumbnail) {
          const cache = cacheLocation(asset.url,current.id,false,context.scope,context.owner)
          await writeImageKitCache(cache.key,cache.path,thumbnail,context.scope).catch(()=>{})
        }
      }
      if (!sameAccount(context) || context.signal.aborted) return null
      await imageKitStorage('receipts','put',{ key:job.key,owner:context.owner,...asset })
      if (native) {
        const linked = await (await import('../repository/local/index.ts')).attachImageKitMetadata(current,asset)
        if (linked) await putAttachment(context,current.kind,current.recordId,{...asset,path:current.path,caption:linked.caption},linked.artwork)
        if (linked && current.source) await (await import('../repository/local/photoFiles.ts')).removePhotoSource(current.source,context.scope)
        if (!linked && current.source && sameAccount(context)) await action(context,{action:'discard',id:current.id,fileId:asset.fileId})
      }
      await imageKitStorage('queue','delete',job.key)
      return asset
    } catch (error) {
      const pending = await imageKitStorage('queue','get',job.key)
      if (pending && !controller.signal.aborted) await imageKitStorage('queue','put',{ ...pending,attempts:attempt,error:true,
        retryAt:Date.now() + ([2500,8000,25000][attempt-1] ?? Math.min(900_000,60_000*2**Math.min(attempt-4,4))) })
      throw error
    }
  }
  const result = (navigator.locks?.request('xingxuji-imagekit:'+job.key,execute) ?? execute())
    .finally(() => { inFlight.delete(job.key); activeTransfers.delete(job.key); notify() })
  inFlight.set(job.key,result)
  return result
}

export async function enqueueImageKitPhoto(kind, recordId, blob, config, onProgress) {
  if (!mimeTypes.includes(blob?.type) || !blob.size || blob.size > config.maxBytes) throw new Error('请选择符合大小限制的 JPG、PNG 或 WebP 图片。')
  const scope = accountScope.value
  if (!scope || config.scope !== scope) throw new Error('当前档案已切换，请重新选择图片。')
  const id = newImageKitPhotoId()
  const path = `${native ? 'demo' : config.owner}/${recordId}/${id}.webp`
  const job = { key:scope+'/'+id,id,owner:config.owner,scope,kind,recordId,path,blob,attempts:0,retryAt:0 }
  await imageKitStorage('queue','put',job)
  notify()
  onProgress?.(100)
  return { path,url:'',caption:'',queued:true }
}

export function uploadImageKitAvatar(client, owner, id, blob) {
  return uploadOne({ client,owner },{ id,kind:'avatar',recordId:owner,blob,attempts:1 })
}

export async function queueWebAvatar(owner,id,blob,expectedVersion) {
  if (!owner || owner !== accountScope.value || !expectedVersion) throw new Error('请重新打开个人资料后保存。')
  await imageKitStorage('receipts','put',{key:owner+'/profile-avatar-current',id})
  await imageKitStorage('queue','put',{ key:owner+'/'+id, id, owner, scope:owner, kind:'avatar', recordId:owner,
    operation:'publish-avatar', blob, expectedVersion, attempts:0, retryAt:Date.now()+5000 })
  notify()
}

export async function supersedeWebAvatar(owner) {
  if (owner) await imageKitStorage('receipts','delete',owner+'/profile-avatar-current').catch(()=>{})
}

async function putAttachment({owner,scope},kind,recordId,photo,artwork) {
  const id = imageKitPhotoId(photo.path)
  if (!id) return
  await imageKitStorage('queue','put',{key:scope+'/attach/'+id,id,owner,scope,kind,recordId,
    caption:photo.caption,artwork,operation:'attach',attempts:0,retryAt:Date.now()+1000})
}

export async function queueWebPhotoAttachments(kind, recordId, photos, artwork = false) {
  const owner = accountScope.value
  if (!supabase || !owner || cloudUser.value?.id !== owner) return
  for (const photo of photos) {
    if (photo.path.startsWith(`${owner}/${recordId}/`)) await putAttachment({ owner,scope:owner },kind,recordId,photo,artwork)
  }
  notify()
}

export async function resolveImageKitAvatar(url, owner, { original=false, signal, cacheOnly=false } = {}) {
  const match = /^https:\/\/ik\.imagekit\.io\/[\w-]+\/xingxuji-private\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.webp$/i.exec(url ?? '')
  if (!match || match[1] !== owner || !accountScope.value) return ''
  const scope = accountScope.value
  const cache = await cacheInfo(url,match[2],original,scope,owner)
  if (signal?.aborted) return ''
  if (cache.blob) return URL.createObjectURL(cache.blob)
  if (cacheOnly || navigator.onLine === false) return ''
  const context = await identity()
  if (context.owner !== owner || context.scope !== scope) return ''
  const { assets } = await action(context,{ action:'view',kind:'avatar',ids:[match[2]],original })
  const src = await deliverAsset(assets[0],cache,scope,signal)
  if (signal?.aborted || scope !== accountScope.value) {
    if (src.startsWith('blob:')) URL.revokeObjectURL(src)
    return ''
  }
  return src
}

let queueWork
export function flushImageKitQueue({ client, owner, scope, reset = false, allowMobile = false } = {}) {
  const currentScope=accountScope.value, currentOwner=cloudUser.value?.id
  if (queueWork) {
    if (!reset) return queueWork
    // A foreground retry must run even when a background scan was already in progress.
    return queueWork.catch(()=>{}).then(()=>{
      if (currentScope !== accountScope.value || currentOwner !== cloudUser.value?.id) return 0
      return flushImageKitQueue({client,owner,scope,reset,allowMobile})
    })
  }
  queueWork = runImageKitQueue({ client,owner,scope,reset,allowMobile }).finally(()=>{
    queueWork=undefined
    imageKitProgress.value=null
    window.dispatchEvent(new Event('xingxuji:imagekit-status'))
  })
  return queueWork
}

async function runImageKitQueue({ client,owner,scope,reset,allowMobile }) {
  if (navigator.onLine === false || !accountScope.value || !cloudUser.value) return 0
  const context = client ? {client,owner,scope} : await identity()
  if (context.owner !== cloudUser.value?.id || context.scope !== accountScope.value) return 0
  const owned = job => job.scope === context.scope && job.owner === context.owner
  const known = (await imageKitStorage('queue','getAll')).filter(owned)
  if (native && imageKitSettings.value) {
    const sources = await (await import('../repository/local/photoFiles.ts')).localBackfillPhotos(context.scope)
    const keys = new Set(known.map(job=>job.key))
    for (const source of sources) {
      const id = newImageKitPhotoId(source.uuid)
      const key = context.scope+'/'+id
      if (keys.has(key)) continue
      const job = { key,id,owner:context.owner,scope:context.scope,kind:source.kind,recordId:source.recordId,
        path:`demo/${source.recordId}/${id}.webp`,source,attempts:0,retryAt:0 }
      await imageKitStorage('queue','put',job)
      known.push(job)
      keys.add(key)
    }
  }
  if (reset) for (const job of known) {
    if (inFlight.has(job.key) || !job.retryAt) continue
    job.retryAt=0
    await imageKitStorage('queue','put',job)
  }
  const connection = navigator.connection
  const mobileState = appStore.platform.native ? await (async () => {
    const { registerPlugin } = await import('@capacitor/core')
    return requestWithTimeout(()=>registerPlugin('ModelDevice').mediaNetwork(),1500).catch(()=>null)
  })() : null
  const restricted = !allowMobile && appStore.platform.native && imageKitWifiOnly.value && !(mobileState?.wifi ?? (connection?.type==='wifi'))
  if (!sameAccount(context)) return 0
  imageKitWaitingWifi.value = Boolean(restricted && known.some(job=>!['delete','attach'].includes(job.operation)))
  const lowPower = mobileState?.lowPower || imageKitDataSaver.value || connection?.saveData
  const width = lowPower ? 1 : appStore.platform.native ? 2 : 4
  const runnable = known.filter(job => job.retryAt <= Date.now() && (job.operation === 'delete'
    || (imageKitSettings.value && (job.operation === 'attach' ? (!native || imageKitRequired.value) : !restricted)))).slice(0,50)
  let done = 0
  let uploaded = 0
  if (runnable.length) imageKitProgress.value = { done,total:runnable.length }
  for (let offset=0; offset<runnable.length; offset+=10) {
    if (offset) await new Promise(resolve=>setTimeout(resolve,1000))
    const batch = runnable.slice(offset,offset+10)
    for (let step=0; step<batch.length; step+=width) {
      if (context.scope !== accountScope.value || context.owner !== cloudUser.value?.id) return 0
      await Promise.all(batch.slice(step,step+width).map(async job=>{
        if (await executeJob(context,job).catch(()=>null)) uploaded++
        imageKitProgress.value = { done:++done,total:runnable.length }
      }))
    }
  }
  // A successful upload can create a new attachment after the queue snapshot.
  if (native && uploaded && imageKitRequired.value && sameAccount(context)) {
    const attachments = (await imageKitStorage('queue','getAll')).filter(job =>
      owned(job) && job.operation==='attach' && !job.attempts && !known.some(old=>old.key===job.key))
    for (const job of attachments) {
      if (!sameAccount(context)) return 0
      await executeJob(context,job).catch(()=>null)
    }
  }
  const remaining = (await imageKitStorage('queue','getAll')).filter(job => owned(job) && job.operation!=='delete')
  if (native && uploaded && sameAccount(context) && !remaining.some(job=>job.operation!=='attach')) {
    const { auditLocalCloudPhotos } = await import('../repository/local/photoFiles.ts')
    const count = await auditLocalCloudPhotos(context.scope,context.owner)
    auditResult.value = { scope:context.scope,owner:context.owner,count }
    if (count) console.warn('图片补传校验发现引用异常',count)
  }
  return remaining.length
}

export async function imageKitQueueStatus() {
  const scope = accountScope.value
  if (!scope) return 0
  const owner = cloudUser.value?.id
  const jobs = (await imageKitStorage('queue','getAll')).filter(job => job.scope === scope && (!owner || job.owner === owner)
    && job.operation !== 'delete' && (!native || imageKitRequired.value || job.operation !== 'attach'))
  const ids = new Set(jobs.map(job=>job.id))
  if (native) for (const source of await (await import('../repository/local/photoFiles.ts')).localBackfillPhotos(scope)) ids.add(newImageKitPhotoId(source.uuid))
  return ids.size
}

export async function imageKitReceipt(path) {
  const id = imageKitPhotoId(path)
  if (!id || !accountScope.value) return null
  const receipt = await imageKitStorage('receipts','get',accountScope.value+'/'+id)
  const owner = cloudUser.value?.id ?? preferences.value?.owner
  return owner && receipt?.owner === owner ? { url:receipt.url,fileId:receipt.fileId } : null
}

export async function discardImageKitPhoto(kind,recordId,photo) {
  const id = imageKitPhotoId(photo.path)
  const scope = accountScope.value
  const key = scope+'/'+id
  if (!scope || !id || photo.path.split('/')[1] !== recordId) return
  const owner = cloudUser.value?.id
  const current = await imageKitStorage('queue','get',key)
  await clearImageKitPhotoCache(scope,id).catch(()=>{})
  if (current && owner && current.owner !== owner) return
  if (!owner) {
    if (current?.operation !== 'delete') await imageKitStorage('queue','delete',key)
    await imageKitStorage('queue','delete',scope+'/attach/'+id)
    notify()
    return
  }
  if (inFlight.has(key)) await inFlight.get(key).catch(()=>{})
  await imageKitStorage('queue','delete',scope+'/attach/'+id)
  const final = await imageKitStorage('queue','get',key)
  if (owner !== cloudUser.value?.id || scope !== accountScope.value || (final && final.owner !== owner)) return
  if (final && !final.attempts && !final.fileId) {
    await imageKitStorage('queue','delete',key)
  } else {
    await imageKitStorage('queue','put',{ key,id,scope,owner,kind,recordId,operation:'delete',
      fileId:photo.fileId ?? final?.fileId,attempts:0,retryAt:0 })
    void flushImageKitQueue().catch(()=>{})
  }
  notify()
}

const cacheVersion = original => original ? 'original' : 'thumb'

function cacheLocation(url,id,original,scope,owner) {
  if (!scope || !owner || !url) return {}
  try {
    return { key:imageKitCacheKey(url,scope,owner,original),path:'imagekit-cache/'+scope+'/'+owner+'/'+id+'-'+cacheVersion(original) }
  } catch { return {} }
}

async function cacheInfo(url,id,original,scope,owner) {
  const cache = cacheLocation(url,id,original,scope,owner)
  if (!cache.key) return cache
  const legacy = scope+'/'+owner+'/'+id+'/'+cacheVersion(original)
  const blob = await readImageKitCache(cache.key).catch(()=>null) ?? await readImageKitCache(legacy).catch(()=>null)
  return { ...cache,blob }
}

async function deliverAsset(asset,cache,scope,signal,limit=Infinity) {
  if (!asset?.signedUrl) return ''
  try {
    const response = await fetch(asset.signedUrl,{ signal,referrerPolicy:'no-referrer' })
    if (!response.ok) return ''
    const type = response.headers.get('content-type')?.split(';')[0]
    if (!mimeTypes.includes(type)) return ''
    const manual = () => Object.assign(new Error('请确认加载高清原图'),{code:'MEDIA_MANUAL'})
    if (Number(response.headers.get('content-length')) > limit) {
      void response.body?.cancel().catch(()=>{})
      throw manual()
    }
    let blob
    if (Number.isFinite(limit) && response.body?.getReader) {
      const reader = response.body.getReader()
      const chunks = []
      let size = 0
      try {
        for (;;) {
          const {value,done} = await reader.read()
          if (done) break
          size += value.byteLength
          if (size > limit) { await reader.cancel(); throw manual() }
          chunks.push(value)
        }
      } finally { reader.releaseLock() }
      blob = new Blob(chunks,{type})
    } else blob = await response.blob()
    if (cache.key) await writeImageKitCache(cache.key,cache.path,blob,scope).catch(()=>{})
    return URL.createObjectURL(blob)
  } catch (error) {
    if (error?.code === 'MEDIA_MANUAL') throw error
    return ''
  }
}

async function originalImage(kind,photo,signal,options) {
  return (await resolveImages(kind,[photo],true,signal,options))[0]?.url ?? ''
}

async function resolveImages(kind,photos,original,signal,{cacheOnly=false,limit=Infinity}={}) {
  const scope = accountScope.value
  const owner = cloudUser.value?.id ?? preferences.value?.owner ?? ''
  const resolved = await Promise.all(photos.map(async photo => {
    const id = imageKitPhotoId(photo.path)
    let local = ''
    if (native && photo.path) {
      const { photoUrl } = await import('../repository/local/photoFiles.ts')
      local = await photoUrl(kind,photo.path,original).catch(()=> '')
    }
    const cacheOwner = native && !cloudUser.value ? photo.url?.match(/\/xingxuji-private\/([0-9a-f-]{36})\//i)?.[1] || owner : owner
    const cached = local ? {} : await cacheInfo(photo.url,id,original,scope,cacheOwner)
    if (!local && cached.blob) local = URL.createObjectURL(cached.blob)
    if (!local && original) {
      const queued = await imageKitStorage('queue','get',scope+'/'+id).catch(()=>null)
      if (queued && queued.owner === owner && queued.blob) local = URL.createObjectURL(queued.blob)
    }
    return { id,photo,cache:cached,local }
  }))
  const needsUrl = resolved.filter(item=>!item.local)
  let byId = new Map()
  if (!cacheOnly && needsUrl.length && owner && cloudUser.value?.id === owner && navigator.onLine !== false && !signal?.aborted) {
    try {
      const context = await identity()
      if (context.scope === scope && context.owner === owner) {
        const { assets } = await action(context,{ action:'view',kind,ids:needsUrl.map(item=>item.id),original })
        byId = new Map(assets.map(asset=>[asset.id,asset]))
      }
    } catch {}
  }
  return Promise.all(resolved.map(async ({ id,photo,cache,local }) => {
    const asset = byId.get(id)
    if (!cache.key && asset) cache = cacheLocation(asset.url ?? photo.url,id,original,scope,owner)
    const url = local || await deliverAsset(asset,cache,scope,signal,limit)
    const expired = signal?.aborted || scope !== accountScope.value || Boolean(cloudUser.value && cloudUser.value.id !== owner)
    if (expired && url.startsWith('blob:')) URL.revokeObjectURL(url)
    return { ...photo,url:expired ? '' : url,imageKit:true,managed:true,
      loadOriginal:original ? undefined : (signal,options) => originalImage(kind,photo,signal,options) }
  }))
}

export async function resolveImageKitPhotos(kind,photos,{ thumbnails = true } = {}) {
  if (!photos.length) return []
  if (!thumbnails) return photos.map(photo=>({ ...photo,url:'',imageKit:true,managed:true,
    loadOriginal:(signal,options) => originalImage(kind,photo,signal,options) }))
  return resolveImages(kind,photos,false)
}

export function startImageKitQueue() {
  if (!cloudAuthAvailable) return () => {}
  let timer
  let running = false
  let resetPending = false
  let disposed = false
  const retry = async (reset = false) => {
    if (reset) resetPending = true
    if (running || disposed || document.hidden || navigator.onLine === false) return
    clearTimeout(timer)
    running = true
    try {
      if (native && !cloudUser.value && cloudBound.value && accountScope.value) await archiveCloudSession().catch(()=>{})
      if (!cloudUser.value) return
      const recover = resetPending
      resetPending = false
      await flushImageKitQueue({ reset:recover })
      const scope = accountScope.value
      const owner = cloudUser.value?.id ?? preferences.value?.owner
      const jobs = await imageKitStorage('queue','getAll')
      const canUpload = imageKitSettings.value
      const next = jobs.reduce((min,job) => job.scope === scope && job.owner === owner && (job.operation === 'delete'
        || (canUpload && (job.operation !== 'attach' || !native || imageKitRequired.value)))
        ? Math.min(min,job.retryAt) : min, Infinity)
      if (!disposed) timer = setTimeout(retry,Math.min(300_000,Math.max(imageKitWaitingWifi.value && next<=Date.now() ? 15_000 : 1000,next-Date.now())))
    } catch {
      if (!disposed && navigator.onLine!==false) timer=setTimeout(retry,15_000)
    }
    finally {
      running = false
      if (resetPending && !disposed && !document.hidden && navigator.onLine !== false && cloudUser.value) void retry()
    }
  }
  const trigger = () => { void retry() }
  const reconnect = () => { void retry(true) }
  const stopSession = watch([accountScope,()=>cloudUser.value?.id,imageKitRequired,imageKitSettings],() => {
    for (const {controller,context,operation} of activeTransfers.values()) {
      if (!sameAccount(context) || (operation !== 'delete' && (!imageKitSettings.value || (operation === 'attach' && native && !imageKitRequired.value)))) {
        controller.abort()
      }
    }
    trigger()
  },{ flush:'sync' })
  const stopResume = watch(nativeActive,active => { if (active) reconnect() })
  const otherTab = () => { modeVersion.value++; window.dispatchEvent(new Event('xingxuji:imagekit-change')) }
  window.addEventListener('online',reconnect)
  window.addEventListener('focus',trigger)
  window.addEventListener('xingxuji:imagekit-change',trigger)
  window.addEventListener('xingxuji:archive-mutation',trigger)
  document.addEventListener('visibilitychange',trigger)
  navigator.connection?.addEventListener?.('change',reconnect)
  sharedChannel?.addEventListener('message',otherTab)
  void retry()
  return () => {
    disposed = true
    clearTimeout(timer)
    stopSession()
    stopResume()
    window.removeEventListener('online',reconnect)
    window.removeEventListener('focus',trigger)
    window.removeEventListener('xingxuji:imagekit-change',trigger)
    window.removeEventListener('xingxuji:archive-mutation',trigger)
    document.removeEventListener('visibilitychange',trigger)
    navigator.connection?.removeEventListener?.('change',reconnect)
    sharedChannel?.removeEventListener('message',otherTab)
  }
}
