import { appStore } from '../../stores/appStore.js'
import { newestBackupFirst } from './backupNames'
import { openArchiveDb } from './db'
import { archiveFiles, bytesToBase64 } from './platformFiles'

const endpoint = 'https://dav.jianguoyun.com/dav/xingxuji/'
const secret = 'xingxuji-nutstore'
const zipName = /^xingxuji_backup_\d{8}_\d{4}(?:_\d+)?\.zip$/
const delays = [30_000, 120_000, 600_000]
let timer
let uploading = false
type Credentials = { username: string, password: string }
const ensureNative = () => { if (appStore.platform.web) throw new Error('坚果云备份需要已安装的星序集。') }

async function credential(value?: Credentials | null) {
  ensureNative()
  if (appStore.platform.desktop) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<Credentials | null>('archive_dav_secret', { action: value === undefined ? 'get' : value ? 'set' : 'remove', credential: value ?? null })
  }
  const { SecureStorage } = await import('@aparajita/capacitor-secure-storage')
  if (value === undefined) return await SecureStorage.get(secret, false, false) as Credentials | null
  if (value === null) await SecureStorage.remove(secret, false)
  else await SecureStorage.set(secret, value, false, false)
  return null
}

async function localStatus() {
  const [config] = await (await openArchiveDb()).select<{ value: string }>("SELECT value FROM archive_meta WHERE key='webdav_status'")
  return config ? JSON.parse(config.value) : { enabled: false, lastUpload: null, count: 0, pending: [] }
}

const store = async status => (await openArchiveDb()).execute(
  "INSERT INTO archive_meta(key,value) VALUES('webdav_status',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  [JSON.stringify(status)])
export const webDavStatus = localStatus

export async function configureWebDav(username: string, password: string, enabled: boolean) {
  ensureNative()
  if (enabled && (!username.trim() || !password.trim())) throw new Error('请输入坚果云账号和应用密码。')
  await credential(enabled ? { username: username.trim(), password: password.trim() } : null)
  await store({ ...await localStatus(), enabled, pending: [], error: '' })
  if (!enabled) clearTimeout(timer)
}

async function request(method, name = '', file?: string) {
  if (name && !zipName.test(name)) throw new Error('只允许访问星序集 ZIP 快照。')
  if (appStore.platform.desktop) {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<{ status: number, body: string }>('archive_dav_request', { method, name, local: file ?? null })
  }
  const account = await credential()
  if (!account) throw new Error('请先配置坚果云应用密码。')
  const { CapacitorHttp } = await import('@capacitor/core')
  const { FileTransfer } = await import('@capacitor/file-transfer')
  const headers = { Authorization: 'Basic ' + bytesToBase64(new TextEncoder().encode(account.username + ':' + account.password)) }
  const url = endpoint + (name ? encodeURIComponent(name) : '')
  if (file) {
    const uri = 'file://' + await (await archiveFiles()).uri(file)
    if (method === 'GET') {
      await FileTransfer.downloadFile({ url, path: uri, headers, disableRedirects: true })
      return { status: 200, body: '' }
    }
    const uploaded = await FileTransfer.uploadFile({ url, path: uri, headers: { ...headers, 'Content-Type': 'application/zip' },
      method: 'PUT', chunkedMode: true, disableRedirects: true })
    return { status: Number(uploaded.responseCode), body: '' }
  }
  const response = await CapacitorHttp.request({ method, url, headers: { ...headers, ...(method === 'PROPFIND' ? { Depth: '1' } : {}) },
    responseType: 'text', connectTimeout: 12_000, readTimeout: 12_000, disableRedirects: true })
  return { status: response.status, body: String(response.data ?? '') }
}

const assertStatus = (response, allowed) => {
  if (!allowed.includes(response.status)) throw new Error(`坚果云返回 HTTP ${response.status}。`)
}

export async function listRemoteBackups() {
  const response = await request('PROPFIND')
  if (response.status === 404) return []
  assertStatus(response, [207, 200])
  const xml = new DOMParser().parseFromString(response.body, 'application/xml')
  if (xml.querySelector('parsererror')) throw new Error('无法读取坚果云备份目录。')
  return [...new Set([...xml.getElementsByTagNameNS('*', 'href')].map(node => {
    try { return decodeURIComponent((node.textContent ?? '').split('/').at(-1) ?? '') } catch { return '' }
  }).filter(name => zipName.test(name)))].sort(newestBackupFirst)
}

export async function enqueueWebDav(name: string) {
  if (appStore.platform.web || !zipName.test(name)) return
  const status = await localStatus()
  if (!status.enabled) return
  if (!status.pending.some(job => job.name === name)) status.pending.push({ name, attempts: 0 })
  await store(status)
  runWebDav()
}

export function runWebDav() {
  if (appStore.platform.web || uploading || navigator.onLine === false) return
  clearTimeout(timer)
  uploading = true
  void (async () => {
    const status = await localStatus()
    if (!status.enabled || !status.pending.length) return
    const job = status.pending[0]
    const staging = 'backups/' + job.name + '.thumb-upload'
    try {
      await (await import('./backups')).stageCloudSnapshot(job.name,staging)
      assertStatus(await request('MKCOL'), [200, 201, 405])
      assertStatus(await request('PUT', job.name,staging), [200, 201, 204])
      const items = await listRemoteBackups()
      for (const name of items.slice(8)) assertStatus(await request('DELETE', name), [200, 204, 404])
      status.lastUpload = new Date().toISOString()
      status.count = Math.min(8, items.length)
      status.error = ''
      status.pending.shift()
      if (status.pending.length) timer = setTimeout(runWebDav, 100)
    } catch (error) {
      status.error = error.message || '本地快照已保存，坚果云上传失败。'
      job.attempts++
      if (job.attempts <= delays.length) timer = setTimeout(runWebDav, delays[job.attempts - 1])
      else status.pending.shift()
    } finally { await (await archiveFiles()).remove(staging).catch(() => {}) }
    const latest = await localStatus()
    if (latest.enabled) await store({ ...status, pending: [...status.pending, ...latest.pending.filter(item =>
      item.name !== job.name && !status.pending.some(current => current.name === item.name))] })
  })().catch(() => {}).finally(() => { uploading = false })
}

export async function downloadRemoteBackup(name: string) {
  if (!zipName.test(name)) throw new Error('备份名称无效。')
  const files = await archiveFiles()
  const staging = 'backups/' + name + '.download'
  try {
    await files.write(staging, new Blob())
    assertStatus(await request('GET', name, staging), [200])
    const file = await files.read(staging)
    if (!file) throw new Error('无法取得下载的快照。')
    const meta = await (await import('./backups')).backupPreview(file)
    const path = 'backups/' + name
    if (await files.read(path)) return { file, meta }
    await files.move(staging, path)
    return { file, meta }
  } finally { await files.remove(staging) }
}

export function startWebDav() {
  if (appStore.platform.web) return () => {}
  window.addEventListener('online', runWebDav)
  runWebDav()
  return () => { window.removeEventListener('online', runWebDav); clearTimeout(timer) }
}
