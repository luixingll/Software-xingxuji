import { appStore } from '../../stores/appStore.js'

async function run<T>(operation: string, source: Transferable) {
  const { default: SnapshotWorker } = await import('./snapshot.worker.ts?worker&inline')
  const worker = new SnapshotWorker()
  try {
    return await new Promise<T>((resolve, reject) => {
      worker.onmessage = ({ data: { value, error } }) => error ? reject(new Error(error)) : resolve(value)
      worker.onerror = () => reject(new Error('快照后台处理失败。'))
      const payload = source instanceof ArrayBuffer ? new Uint8Array(source) : source
      worker.postMessage({ operation, source:payload },[source])
    })
  } finally { worker.terminate() }
}

export async function snapshotDigest(path: string, input: () => Promise<ReadableStream<Uint8Array>>) {
  if (appStore.platform.desktop) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<string>('archive_sha256',{ path })
  }
  if (appStore.platform.native) {
    const { registerPlugin } = await import('@capacitor/core')
    const device = registerPlugin<{ hashArchive(options: { path: string }): Promise<{ sha256: string }> }>('ModelDevice')
    return (await device.hashArchive({ path })).sha256
  }
  return run<string>('hash',await input())
}

export async function hashSnapshotBytes(bytes: Uint8Array) {
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2,'0')).join('')
}

export function readSnapshotDatabase<T>(bytes: Uint8Array) {
  const source = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice()
  return run<T>('inspect',source.buffer as ArrayBuffer)
}
