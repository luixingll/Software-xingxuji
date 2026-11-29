import { appStore } from '../../stores/appStore.js'
import { archiveFiles, mobileFileTarget } from './platformFiles'
import { findBackup } from './backups'

export function downloadBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(href), 1500)
}

export async function exportSnapshot(id: string) {
  if (!/^(?:pre_restore_)?xingxuji_backup_\d{8}_\d{4}(?:_\d+)?\.zip$/.test(id)) throw new Error('备份名称无效。')
  const files = await archiveFiles()
  if (appStore.platform.desktop) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const fs = await import('@tauri-apps/plugin-fs')
    const chosen = await save({ defaultPath: id, filters: [{ name: '星序集快照', extensions: ['zip'] }] })
    if (!chosen) return
    const source = await files.input('backups/' + id)
    if (!source) throw new Error('找不到备份文件。')
    const output = await fs.open(chosen, { create: true, write: true, truncate: true })
    await source.readable.pipeTo(new WritableStream({
      async write(bytes) {
        let offset = 0
        while (offset < bytes.length) {
          const count = await output.write(bytes.subarray(offset))
          if (!count) throw new Error('备份导出失败。')
          offset += count
        }
      },
      close: () => output.close(),
      abort: () => output.close(),
    }))
    return
  }
  if (appStore.platform.native) {
    const { Share } = await import('@capacitor/share')
    const { Filesystem, Directory } = await import('@capacitor/filesystem')
    const relative = 'backups/' + id
    await Filesystem.deleteFile({ path: id, directory: Directory.Cache }).catch(() => {})
    const target = await mobileFileTarget(relative)
    await Filesystem.copy({ from: target.path, directory: target.directory, to: id, toDirectory: Directory.Cache })
    const { uri } = await Filesystem.getUri({ path: id, directory: Directory.Cache })
    await Share.share({ title: '星序集快照', files: [uri], dialogTitle: '导出到文件' })
    return
  }
  downloadBlob(await findBackup(id), id)
}
