import { appStore } from '../stores/appStore.js'

export const imageKitCacheLimit = 200 * 1024 * 1024

export function imageKitCacheKey(url, scope, owner, original) {
  const value = new URL(url)
  value.searchParams.delete('tr')
  return JSON.stringify([scope,owner,value.href,original ? 'original' : 'thumb'])
}
const isNative = appStore.platform.desktop || appStore.platform.native
let database
let cacheWrites = Promise.resolve()

function openStorage() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('xingxuji-imagekit', 3)
    request.onupgradeneeded = () => {
      for (const name of ['queue','cache','cacheFiles','receipts']) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name,{ keyPath:'key' })
      }
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); database = undefined }
      resolve(request.result)
    }
  }).catch(error => { database = undefined; throw error })
  return database
}

export async function imageKitStorage(name, method, key) {
  const db = await openStorage()
  const transaction = db.transaction(name, ['put','delete'].includes(method) ? 'readwrite' : 'readonly')
  return new Promise((resolve, reject) => {
    const store = transaction.objectStore(name)
    const request = key === undefined ? store[method]() : store[method](key)
    transaction.oncomplete = () => resolve(request.result)
    transaction.onabort = () => reject(transaction.error ?? request.error)
  })
}

async function localFiles() {
  return (await import('../repository/local/platformFiles.ts')).archiveFiles()
}

function cacheTask(task) {
  const result = cacheWrites.then(() => navigator.locks?.request('xingxuji-imagekit-cache',task) ?? task())
  cacheWrites = result.catch(() => {})
  return result
}

export async function readImageKitCache(key) {
  return cacheTask(async () => {
    const item = await imageKitStorage('cache','get',key)
    if (!item) return null
    const file = isNative ? await (await localFiles()).read(item.path) : (await imageKitStorage('cacheFiles','get',key))?.file
    if (!file || file.size !== item.size) {
      await removeFiles(isNative ? await localFiles() : null,[item])
      return null
    }
    await imageKitStorage('cache','put',{ ...item, accessed:Date.now() })
    return file.slice(0,file.size,item.mime)
  })
}

async function removeFiles(files, items) {
  for (const item of items) {
    if (files) await files.remove(item.path)
    else await imageKitStorage('cacheFiles','delete',item.key)
    await imageKitStorage('cache','delete',item.key)
  }
}

export function writeImageKitCache(key, path, file, scope) {
  if (file.size > imageKitCacheLimit) return Promise.resolve()
  return cacheTask(async () => {
    const files = isNative ? await localFiles() : null
    const items = (await imageKitStorage('cache','getAll')).filter(item => item.key !== key)
      .sort((a,b) => a.accessed - b.accessed)
    let size = items.reduce((sum,item) => sum + item.size,0) + file.size
    for (const item of items) {
      if (size <= imageKitCacheLimit) break
      await removeFiles(files,[item])
      size -= item.size
    }
    if (files) await files.write(path,file)
    else await imageKitStorage('cacheFiles','put',{ key,file })
    try {
      await imageKitStorage('cache','put',{ key,path,scope,size:file.size,mime:file.type,accessed:Date.now() })
    } catch (error) {
      if (files) await files.remove(path)
      else await imageKitStorage('cacheFiles','delete',key)
      throw error
    }
  })
}

export async function imageKitCacheSize() {
  return cacheTask(async () => (await imageKitStorage('cache','getAll')).reduce((sum,item)=>sum + item.size,0))
}

export function imageKitCacheStats() {
  return cacheTask(async () => {
    const totals = { thumb:{ count:0,bytes:0 },original:{ count:0,bytes:0 } }
    for (const item of await imageKitStorage('cache','getAll')) {
      const bucket = /(?:\/original|"original"\])$/.test(item.key) ? totals.original : totals.thumb
      bucket.count++
      bucket.bytes += item.size
    }
    return totals
  })
}

export function clearImageKitPhotoCache(scope, id) {
  return cacheTask(async () => removeFiles(isNative ? await localFiles() : null,
    (await imageKitStorage('cache','getAll')).filter(item=>item.scope===scope && item.path.split('/').at(-1)?.startsWith(id+'-'))))
}

export function clearImageKitCache() {
  return cacheTask(async () => removeFiles(isNative ? await localFiles() : null,await imageKitStorage('cache','getAll')))
}
