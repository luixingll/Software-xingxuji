import { appStore } from '../../stores/appStore.js'

export const bytesToBase64 = (bytes: Uint8Array) => {
  let value = ''
  for (let start = 0; start < bytes.length; start += 16384) {
    value += String.fromCharCode(...bytes.subarray(start, start + 16384))
  }
  return btoa(value)
}
const fromBase64 = (value: string) => Uint8Array.from(atob(value), char => char.charCodeAt(0))
const parent = (path: string) => path.split('/').slice(0, -1).join('/')
const filePath = (path: string) => {
  if (!path || path.startsWith('/') || path.split('/').some(part => !part || part === '..' || part === '.' || /[\\:\u0000-\u001f]/.test(part))) {
    throw new Error('档案文件路径无效。')
  }
  return path
}

let browserFiles: Promise<IDBDatabase>
function browserFile<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  browserFiles ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('xingxuji-archive-files-v2', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('files')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  return browserFiles.then(database => new Promise((resolve, reject) => {
    const tx = database.transaction('files', mode)
    const request = action(tx.objectStore('files'))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error || request.error)
  }))
}

interface FileStore {
  read(path: string): Promise<Blob | null>
  write(path: string, file: Blob): Promise<void>
  remove(path: string): Promise<void>
  list(path: string): Promise<string[]>
  move(source: string, target: string): Promise<void>
  uri(path: string): Promise<string>
  output(path: string): Promise<WritableStream<Uint8Array>>
  input(path: string): Promise<{ readable: ReadableStream<Uint8Array>, size: number } | null>
}

function fromBasicFiles(files: Omit<FileStore, 'move' | 'input' | 'output'>): FileStore {
  return {
    ...files,
    async move(source, target) {
      const blob = await files.read(source)
      if (!blob) return
      await files.write(target, blob)
      await files.remove(source)
    },
    async output(path) {
      const parts: Uint8Array[] = []
      return new WritableStream({ write: bytes => { parts.push(bytes) }, close: () => files.write(path, new Blob(parts)) })
    },
    async input(path) {
      const blob = await files.read(path)
      return blob ? { readable: blob.stream(), size: blob.size } : null
    },
  }
}

async function desktopFiles(): Promise<FileStore> {
  const fs = await import('@tauri-apps/plugin-fs')
  const { appDataDir, join } = await import('@tauri-apps/api/path')
  const baseDir = fs.BaseDirectory.AppData
  const options = { baseDir }
  const mkdir = async path => { if (parent(path)) await fs.mkdir(parent(path), { ...options, recursive: true }) }
  async function list(path) {
    if (!await fs.exists(path, options)) return []
    const entries = await fs.readDir(path, options)
    return entries.map(entry => entry.name)
  }
  return {
    async read(path) {
      return await fs.exists(path, options) ? new Blob([await fs.readFile(path, options)]) : null
    },
    async write(path, blob) {
      await mkdir(path)
      await fs.writeFile(path, new Uint8Array(await blob.arrayBuffer()), options)
    },
    async remove(path) { if (await fs.exists(path, options)) await fs.remove(path, options) },
    list,
    async move(source, target) {
      if (!await fs.exists(source, options)) return
      await mkdir(target)
      await fs.rename(source, target, { oldPathBaseDir: baseDir, newPathBaseDir: baseDir })
    },
    async uri(path) { return await join(await appDataDir(), path) },
    async output(path) {
      await mkdir(path)
      const file = await fs.open(path, { ...options, create: true, truncate: true, write: true })
      return new WritableStream({
        async write(bytes) {
          let offset = 0
          while (offset < bytes.length) {
            const written = await file.write(bytes.subarray(offset))
            if (!written) throw new Error('无法写入备份文件。')
            offset += written
          }
        },
        close: () => file.close(),
        abort: () => file.close(),
      })
    },
    async input(path) {
      if (!await fs.exists(path, options)) return null
      const file = await fs.open(path, { ...options, read: true })
      const size = (await file.stat()).size
      return { size, readable: new ReadableStream({
        async pull(controller) {
          const bytes = new Uint8Array(256 * 1024)
          const read = await file.read(bytes)
          if (read === null || read === 0) {
            await file.close()
            controller.close()
          } else controller.enqueue(bytes.subarray(0, read))
        },
        cancel: () => file.close(),
      }) }
    },
  }
}

async function mobileFiles(): Promise<FileStore> {
  const { Filesystem } = await import('@capacitor/filesystem')
  const target = mobileFileTarget
  const exists = async path => Boolean(await Filesystem.stat(await target(path)).catch(() => null))
  const read = async path => {
    if (!await exists(path)) return null
    const { data } = await Filesystem.readFile(await target(path))
    return typeof data === 'string' ? new Blob([fromBase64(data)]) : data
  }
  return {
    read,
    async write(path, blob) {
      await Filesystem.writeFile({ ...await target(path), recursive: true, data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())) })
    },
    async remove(path) { if (await exists(path)) await Filesystem.deleteFile(await target(path)) },
    async list(path) { return await exists(path) ? (await Filesystem.readdir(await target(path))).files.map(file => file.name) : [] },
    async move(from, to) {
      if (!await exists(from)) return
      if (parent(to)) await Filesystem.mkdir({ ...await target(parent(to)), recursive: true }).catch(async error => {
        if (!await exists(parent(to))) throw error
      })
      const source = await target(from)
      const destination = await target(to)
      await Filesystem.rename({ from: source.path, to: destination.path, directory: source.directory })
    },
    async uri(path) { return decodeURIComponent(new URL((await Filesystem.getUri(await target(path))).uri).pathname) },
    async output(path) {
      const relative = await target(path)
      await Filesystem.writeFile({ ...relative, recursive: true, data: '' })
      return new WritableStream({
        async write(bytes) {
          for (let offset = 0; offset < bytes.length; offset += 256 * 1024) {
            await Filesystem.appendFile({ ...relative, data: bytesToBase64(bytes.subarray(offset, offset + 256 * 1024)) })
          }
        },
      })
    },
    async input(path) {
      if (!await exists(path)) return null
      const relative = await target(path)
      const { size } = await Filesystem.stat(relative)
      const { uri } = await Filesystem.getUri(relative)
      const { Capacitor } = await import('@capacitor/core')
      const response = await fetch(Capacitor.convertFileSrc(uri))
      if (!response.ok || !response.body) throw new Error('无法读取本机文件。')
      return { size, readable: response.body }
    },
  }
}

export async function mobileFileTarget(path: string) {
  filePath(path)
  const { Directory } = await import('@capacitor/filesystem')
  if (path.startsWith('imagekit-cache/')) return { directory:Directory.Cache,path }
  return appStore.platform.mobileOS === 'android'
    ? { directory: Directory.External, path: 'Documents/' + path }
    : { directory: Directory.Documents, path }
}

let adapter: Promise<FileStore>
export function archiveFiles(): Promise<FileStore> {
  adapter ??= (async () => {
    const implementation = appStore.platform.desktop ? await desktopFiles()
      : appStore.platform.native ? await mobileFiles()
        : fromBasicFiles({
          read: async path => await browserFile('readonly', store => store.get(path)) ?? null,
          write: async (path, blob) => { await browserFile('readwrite', store => store.put(blob, path)) },
          remove: async path => { await browserFile('readwrite', store => store.delete(path)) },
          list: async path => (await browserFile('readonly', store => store.getAllKeys()))
            .map(String).filter(key => key.startsWith(path + '/')).map(key => key.slice(path.length + 1).split('/')[0])
            .filter((value, index, all) => all.indexOf(value) === index),
          uri: async path => path,
        })
    return {
      read: path => implementation.read(filePath(path)),
      write: (path, blob) => implementation.write(filePath(path), blob),
      remove: path => implementation.remove(filePath(path)),
      list: path => implementation.list(filePath(path)),
      move: (from, to) => implementation.move(filePath(from), filePath(to)),
      uri: path => implementation.uri(filePath(path)),
      input: path => implementation.input(filePath(path)),
      output: path => implementation.output(filePath(path)),
    }
  })()
  return adapter
}

let archiveGuard: Promise<IDBDatabase>
export async function lockBrowserArchive<T>(work: () => Promise<T>): Promise<T> {
  if (navigator.locks?.request) return navigator.locks.request('xingxuji-local-sqlite', work)
  // A separate IndexedDB store supplies a cross-tab lock for older browsers.
  archiveGuard ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('xingxuji-archive-guard', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('guard')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const db = await archiveGuard
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('guard', 'readwrite')
    const guard = tx.objectStore('guard')
    let started = false, finished = false
    let result: T, failure: unknown
    const tick = () => {
      const request = guard.get('lock')
      request.onsuccess = () => {
        if (!started) {
          started = true
          void work().then(value => { result = value }, error => { failure = error }).finally(() => { finished = true })
        }
        if (!finished) tick()
      }
    }
    tick()
    tx.oncomplete = () => failure ? reject(failure) : resolve(result)
    tx.onabort = () => reject(tx.error)
  })
}
