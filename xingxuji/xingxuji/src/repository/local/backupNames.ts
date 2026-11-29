const dateOrder = (name: string) => name.replace(/\.zip$/, '').replace(/^((?:pre_restore_)?xingxuji_backup_\d{8}_\d{4})$/, '$1_01')
export const newestBackupFirst = (a: string, b: string) => dateOrder(b).localeCompare(dateOrder(a), 'en', { numeric: true })
