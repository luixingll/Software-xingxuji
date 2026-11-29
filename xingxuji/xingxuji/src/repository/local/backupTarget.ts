import { appStore } from '../../stores/appStore.js'
import { openArchiveDb } from './db'
import { archiveFiles } from './platformFiles'

const snapshot = /^(?:pre_restore_)?xingxuji_backup_\d{8}_\d{4}(?:_\d+)?\.zip$/
const safe = (entries) => {
  if (entries.some(entry => /\.db(?:-wal|-shm)?$/i.test(entry.name))) {
    throw new Error('请勿用网盘同步数据库文件，仅允许同步 zip 快照')
  }
}
export async function backupTarget() {
  if (!appStore.platform.desktop) return ''
  const [row] = await (await openArchiveDb()).select<{ value: string }>("SELECT value FROM archive_meta WHERE key='backup_target'")
  return row?.value ?? ''
}
export async function selectBackupTarget(reset = false) {
  if (!appStore.platform.desktop) return
  const db = await openArchiveDb()
  if (reset) {
    await db.execute("DELETE FROM archive_meta WHERE key='backup_target'")
    return
  }
  const { open } = await import('@tauri-apps/plugin-dialog')
  const fs = await import('@tauri-apps/plugin-fs')
  const chosen = await open({ title: '选择 ZIP 快照目录', directory: true, multiple: false, recursive: true })
  if (!chosen) return
  safe(await fs.readDir(chosen))
  await db.execute("INSERT INTO archive_meta(key,value) VALUES('backup_target',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",[chosen])
}

export async function validateBackupTarget() {
  const target = await backupTarget()
  if (!target) return
  const fs = await import('@tauri-apps/plugin-fs')
  safe(await fs.readDir(target))
}

export async function mirrorSnapshot(id: string) {
  const folder = await backupTarget()
  if (!folder) return
  const fs = await import('@tauri-apps/plugin-fs')
  const { join } = await import('@tauri-apps/api/path')
  const base = await (await archiveFiles()).uri('backups')
  if (folder.replaceAll('\\','/').replace(/\/$/,'') === base.replaceAll('\\','/').replace(/\/$/,'')) return
  const cached = await fs.readDir(folder)
  safe(cached)
  const staged = await join(folder, id + '.part')
  const target = await join(folder, id)
  try {
    await fs.copyFile(await join(base,id), staged)
    if (await fs.exists(target)) await fs.remove(target)
    await fs.rename(staged,target)
    const rescue = id.startsWith('pre_restore_')
    const order = filename => filename.replace(/\.zip$/, '').replace(/(?<=_\d{4})$/, '_01')
    const names = [...new Set([...cached.map(entry => entry.name), id])].filter(name => snapshot.test(name) && name.startsWith('pre_restore_') === rescue)
      .sort((a,b) => order(b).localeCompare(order(a)))
    for (const stale of names.slice(rescue ? 3 : 8)) await fs.remove(await join(folder,stale))
  } finally { if (await fs.exists(staged)) await fs.remove(staged) }
}
