import {categoryKey,categoryModules} from '../../lib/categories.js'
import { BlobReader, TextReader, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js'
import {categoryValues,insertCategory,type Category} from '../categories'
import { appStore } from '../../stores/appStore.js'
import { parseBackup } from '../../lib/backup.js'
import { localDate } from '../../lib/dates.js'
import { readLocalPhoto } from '../../lib/photos.js'
import { photoMaxBytes } from '../../lib/photoRecords.js'
import { thumbnailOptions } from '../../lib/photoThumbnails.js'
import { entryTables, isModule, modules, uuidPattern, type Entity, type ModuleName, type StoredRow } from '../types'
import { memoryDatabase, openArchiveDb, schemaVersion } from './db'
import { activeArchiveId, archiveChanged, assertArchive, reloadLocalArchive, restoreActiveArchive,
  runLocalWrite, writeState, writeStored } from './index'
import { stamp, toStored } from './model'
import { keepLocalPhotoOriginal, manifestPaths, photoDirectoryPath, photoTables, reconcilePhotoTrash, validPhotoFile, type PhotoFile } from './photoFiles'
import { imageKitPhotoId } from '../../lib/imageKitIdentity.js'
import { archiveFiles } from './platformFiles'
import { mirrorSnapshot, validateBackupTarget } from './backupTarget'
import { newestBackupFirst } from './backupNames'
import { hashSnapshotBytes, readSnapshotDatabase, snapshotDigest } from './snapshotCompute'

const appVersion = import.meta.env.VITE_APP_VERSION || '1.0.0'
const backupName = /^(?:pre_restore_)?xingxuji_backup_\d{8}_\d{4}(?:_\d+)?\.zip$/
const backupDir = 'backups'
const maxDb = 300 * 1024 * 1024
const maxManifest = 256 * 1024
let currentSnapshot: Promise<BackupInfo> | null = null
export type BackupMeta = {
  schema_version: number, app_version: string, created_at: string, device: string,
  counts: Record<string, number>, photo_files: number, db_bytes: number, checksum: string,
  photo_mode?: 'references',
}
export type BackupInfo = { id: string, size: number, meta?: BackupMeta }
interface Snapshot {
  meta: BackupMeta
  records: Record<ModuleName, StoredRow[]>
  photos: PhotoFile[]
  zip: ZipReader
  files: Map<string, any>
  categories: (Category & {profile_id:string})[]
  initializedCategories: string[]
  bindings: Entity[]
}

const nowWithOffset = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Shanghai' }).replace(' ', 'T') + '+08:00'
const summary = (records: Snapshot['records']) => Object.fromEntries(modules.map(name => [name, records[name].length]))

async function ensureBackupDirectory() {
  const files = await archiveFiles()
  const paths = await files.list(backupDir)
  if (paths.some(path => /\.db(?:-wal|-shm)?$/i.test(path))) {
    throw new Error('请勿用网盘同步数据库文件，仅允许同步 zip 快照')
  }
  return paths
}

async function readBackupSize(path: string) {
  const input = await (await archiveFiles()).input(path)
  if (!input) return 0
  await input.readable.cancel()
  return input.size
}

export async function listBackups(): Promise<BackupInfo[]> {
  const files = await ensureBackupDirectory()
  return Promise.all(files.filter(name => backupName.test(name)).sort(newestBackupFirst).map(async id =>
    ({ id, size: await readBackupSize(backupDir + '/' + id) })))
}

export async function findBackup(id: string) {
  if (!backupName.test(id)) throw new Error('备份名称无效。')
  const file = await (await archiveFiles()).read(backupDir + '/' + id)
  if (!file) throw new Error('找不到备份文件。')
  return file
}

async function migrateReferencedPhotos() {
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  for (const [kind, table] of Object.entries(photoTables)) {
    const records = await db.select<{ data: string }>(`SELECT data FROM ${table} WHERE profile_id=? AND deleted_at IS NULL`, [profile])
    for (const raw of records) {
      const row = JSON.parse(raw.data)
      const photos = kind === 'wish-cover' ? [{ path: row.cover_path }] : row.images ?? row.image_urls ?? row.payload?.images ?? []
      for (const { path } of photos) if (typeof path === 'string' && path.startsWith('demo/')) await readLocalPhoto(kind, path)
    }
  }
}

export function backupNow({ preRestore = false, onProgress = (_: string) => {} } = {}): Promise<BackupInfo> {
  if (!preRestore && currentSnapshot) return currentSnapshot
  const job = runLocalWrite(() => writeBackup({ preRestore, onProgress }))
  if (!preRestore) {
    currentSnapshot = job
    job.then(() => { currentSnapshot = null }, () => { currentSnapshot = null })
  }
  return job
}

async function writeBackup({ preRestore, onProgress }: { preRestore: boolean, onProgress: (progress: string) => void }): Promise<BackupInfo> {
  const names = await ensureBackupDirectory()
  if (!preRestore) await validateBackupTarget()
  const db = await openArchiveDb()
  if (preRestore) await migrateReferencedPhotos()
  await reconcilePhotoTrash()
  const files = await archiveFiles()
  const temp = '.archive-tmp/' + crypto.randomUUID() + '.db'
  const time = nowWithOffset()
  const base = (preRestore ? 'pre_restore_' : '') + 'xingxuji_backup_' + time.slice(0, 10).replaceAll('-', '') + '_' + time.slice(11, 16).replace(':', '')
  const suffix = names.filter(name => name === base + '.zip' || (name.startsWith(base + '_') && backupName.test(name)))
    .reduce((highest,name) => Math.max(highest,Number(name.slice(base.length+1,-4)) || 1),0) + 1
  const id = base + (suffix === 1 ? '' : '_' + String(suffix).padStart(2, '0')) + '.zip'
  const path = backupDir + '/' + id
  const staging = backupDir + '/' + id + '.part'
  onProgress('正在生成快照…')
  try {
    await db.vacuum(temp)
    const dbBytes = await readBackupSize(temp)
    if (!dbBytes || dbBytes > maxDb) throw new Error('无法读取快照数据库，或数据库超过 300 MB。')
    const rows = await db.select<{ name: string, count: number }>(modules.map(table => `SELECT '${table}' AS name,count(*) AS count FROM "${table}"`).join(' UNION ALL '))
    const photos = preRestore ? await db.select<PhotoFile>('SELECT * FROM photo_files') : []
    const photosToZip: string[] = []
    for (const photo of photos.filter(validPhotoFile).flatMap(manifestPaths)) if (await readBackupSize(photo)) photosToZip.push(photo)
    onProgress('正在校验快照文件…')
    const checksum = await snapshotDigest(temp,async () => (await files.input(temp))!.readable)
    const meta: BackupMeta = { schema_version: schemaVersion, app_version: appVersion, created_at: time,
      device: appStore.platform.desktop ? 'tauri' : appStore.platform.native ? 'capacitor' : 'browser',
      counts: Object.fromEntries(rows.map(row => [row.name,row.count])), photo_files: photosToZip.length,
      db_bytes: dbBytes, checksum, photo_mode:'references' }
    onProgress('正在打包快照…')
    if (appStore.platform.desktop) {
      const { invoke } = await import('@tauri-apps/api/core')
      await files.write(staging, new Blob())
      await invoke('archive_stream_zip', { database: temp, photos: photosToZip, target: staging, meta: JSON.stringify(meta) })
    } else await packSnapshot(staging,temp,photosToZip,meta,onProgress)
    await files.move(staging, path)
    if (!preRestore) await mirrorSnapshot(id)
    const published = (await files.list(backupDir)).filter(name => backupName.test(name) && name.startsWith('pre_restore_') === preRestore)
    published.sort(newestBackupFirst)
    for (const obsolete of published.slice(preRestore ? 3 : 8)) await files.remove(backupDir + '/' + obsolete)
    if (!preRestore) await db.execute("INSERT INTO archive_meta(key,value) VALUES('last_backup',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [time])
    return { id, meta, size: await readBackupSize(path) }
  } finally {
    await Promise.allSettled([files.remove(temp), files.remove(staging)])
  }
}

async function packSnapshot(staging, temp, photos, meta, onProgress) {
  const files = await archiveFiles()
  const zip = new ZipWriter(await files.output(staging))
  try {
    const database = await files.input(temp)
    if (!database) throw new Error('快照数据库已丢失。')
    await zip.add('xingxuji.db', database.readable, { uncompressedSize: database.size,
      onprogress: written => onProgress(`正在打包快照 ${Math.floor(100 * written / database.size)}%…`) })
    for (const [index, photo] of photos.entries()) {
      const input = await files.input(photo)
      if (!input) throw new Error('照片无法打包。')
      await zip.add(photo, input.readable, { uncompressedSize: input.size, level: 0 })
      if ((index + 1) % 10 === 0) onProgress(`正在打包照片 ${index + 1}/${photos.length}…`)
    }
    await zip.add('meta.json', new TextReader(JSON.stringify(meta)), { level: 0 })
  } finally { await zip.close() }
}

export async function weeklyBackup() {
  const db = await openArchiveDb()
  const [last] = await db.select("SELECT value FROM archive_meta WHERE key='last_backup'")
  if (!last?.value || Date.now() - Date.parse(String(last.value)) > 7 * 86400000) return backupNow()
}

function validStoredRow(table: ModuleName, row: StoredRow) {
  if (!uuidPattern.test(row.uuid) || !uuidPattern.test(row.profile_id)
    || (table === 'profiles' && row.uuid !== row.profile_id)
    || !Number.isFinite(Date.parse(row.created_at)) || !Number.isFinite(Date.parse(row.updated_at))
    || ![0, 1].includes(row.is_archived) || !['local', 'dirty', 'synced'].includes(row.sync_state)
    || (row.deleted_at != null && !Number.isFinite(Date.parse(row.deleted_at)))
    || (row.record_date != null && !/^\d{4}-\d{2}-\d{2}$/.test(row.record_date))
    || !Number.isSafeInteger(row.duration_sec) || row.duration_sec < 0
    || typeof row.data !== 'string' || row.data.length > 2_000_000) throw new Error('备份包含无效记录。')
  const data = JSON.parse(row.data)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('备份包含无效记录。')
  return row
}

function validateMeta(meta: BackupMeta) {
  if (!meta || !Number.isInteger(meta.schema_version)) throw new Error('文件不是有效的星序集备份包。')
  if (meta.schema_version !== schemaVersion) throw new Error('版本不同，需先升级。')
  if (!Number.isFinite(Date.parse(meta.created_at)) || !/^[a-f0-9]{64}$/i.test(meta.checksum)
    || !Number.isSafeInteger(meta.db_bytes) || meta.db_bytes < 0 || meta.db_bytes > maxDb
    || !Number.isSafeInteger(meta.photo_files) || meta.photo_files < 0 || meta.photo_files > 100_000
    || !meta.counts || typeof meta.counts !== 'object' || Object.values(meta.counts).some(count => !Number.isSafeInteger(count) || count < 0)) {
    throw new Error('文件不是有效的星序集备份包。')
  }
  return meta
}

async function readEntry(entry, max: number) {
  if (!entry || entry.directory || entry.encrypted || entry.uncompressedSize > max) throw new Error('文件不是有效的星序集备份包。')
  const bytes = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true })
  if (bytes.length > max || bytes.length !== entry.uncompressedSize) throw new Error('备份文件的长度无效。')
  return bytes
}

export async function inspectBackup(blob: Blob): Promise<Snapshot> {
  const zip = new ZipReader(new BlobReader(blob))
  try {
    const files = new Map()
    const entries = await zip.getEntries()
    if (entries.length > 100_020) throw new Error('备份文件过多。')
    for (const entry of entries) {
      if (entry.directory && /^(?:trash\/)?photos\/(?:\d{4}\/)?$/.test(entry.filename)) continue
      if (files.has(entry.filename) || (!['meta.json', 'xingxuji.db', 'records.json', 'README.txt', 'schema_version'].includes(entry.filename)
        && !photoDirectoryPath.test(entry.filename))) throw new Error('文件不是有效的星序集备份包。')
      files.set(entry.filename, entry)
    }
    const content = await readEntry(files.get('meta.json'), maxManifest)
    const meta = validateMeta(JSON.parse(new TextDecoder().decode(content)))
    const portable = !files.has('xingxuji.db') && files.has('records.json')
    const bytes = await readEntry(files.get(portable ? 'records.json' : 'xingxuji.db'), maxDb)
    if (bytes.length !== meta.db_bytes || await hashSnapshotBytes(bytes) !== meta.checksum) throw new Error('备份校验失败，文件可能已损坏。')
    let records, photos
    let bindings: Entity[] = []
    let categories: Snapshot['categories'] = []
    let initializedCategories: string[] = []
    if (portable) {
      records = Object.fromEntries(modules.map(table => [table, []]))
      const source = JSON.parse(new TextDecoder().decode(bytes))
      const profile = activeArchiveId.value
      const { role: _role, ...included } = source.tables?.profiles?.[0] ?? source.profile ?? { label: '网页导入', theme: 'light' }
      records.profiles.push(toStored('profiles', profile, profile, { ...included, is_active: 1 }, 'local', null, true))
      photos = (source.photo_manifest ?? []).map(photo=>({ ...photo,profile_id:profile,deleted_at:null,thumb_dirty:1 }))
      const hashes = new Set(photos.map(photo=>photo.ref_id+'/'+photo.uuid+'.webp'))
      const localPhoto = image => {
        if (!image?.path) return image
        const [,id,name] = image.path.split('/')
        if (imageKitPhotoId(image.path)) return { ...image, path:`demo/${id}/${name}` }
        return hashes.has(id+'/'+name) ? { ...image,url:'',path:`demo/${id}/${name}` } : null
      }
      const localList = images => Array.isArray(images) ? images.map(localPhoto).filter(Boolean) : []
      const include = (table: ModuleName,row: Entity) => {
          if (typeof row?.id!=='string' || !uuidPattern.test(row.id)) throw new Error('备份中的记录标识无效。')
          const cover = localPhoto({path:row.cover_path,url:row.cover_url})
          const entity = { ...row }
          if (Object.hasOwn(row,'images')) entity.images = localList(row.images)
          if (Object.hasOwn(row,'image_urls')) entity.image_urls = localList(row.image_urls)
          if (table==='wishlist') { entity.cover_path=cover?.path ?? null; entity.cover_url=cover?.url ?? null }
          records[table].push(toStored(table,profile,row.id,entity,'local',null,true))
      }
      const extras = ['diary_entry','wishlist','wishlist_logs'] as const
      if (source.tables) {
        const tables = ['entries','tasks','social_record','contacts','essay_record',...extras] as const
        if (source.schema_version!==schemaVersion || Object.keys(source.tables).some(table=>table!=='profiles' && !tables.includes(table as never)) ||
          tables.some(table=>!(['contacts','essay_record'].includes(table) && source.tables[table]===undefined) && !Array.isArray(source.tables[table]))) throw new Error('备份表或版本无效。')
        for (const row of source.tables.entries) {
          const table = Object.hasOwn(entryTables,row?.kind) ? entryTables[row.kind] : null
          if (!table || ['tasks','social_record','contacts','essay_record'].includes(table)) throw new Error('备份中的模块无效。')
          include(table,row)
        }
        for (const table of ['tasks','social_record','contacts','essay_record',...extras] as const) for (const row of source.tables[table] ?? []) include(table,row)
      } else {
        for (const data of parseBackup(source)) include(entryTables[data.kind],data)
        for (const table of extras) for (const row of source[table] ?? []) include(table,row)
        for (const row of source.contacts ?? []) include('contacts',row)
      }
    } else {
      const database = await readSnapshotDatabase<{ version: number, records: Snapshot['records'], photos: PhotoFile[], bindings: Entity[],categories: Snapshot['categories'], initializedCategories?: string[] }>(bytes)
      if (database.version !== schemaVersion) throw new Error('版本不同，需先升级。')
      ;({ records, photos, bindings, categories=[], initializedCategories=[] } = database)
    }
    for (const table of modules) records[table].forEach(row => validStoredRow(table, row))
    for (const row of records.movie_record) {
      const data = JSON.parse(row.data)
      if (data.status==='watching') row.data=JSON.stringify({...data,status:'wishlist'})
    }
    const counts = summary(records)
    if (modules.some(table => (meta.counts[table] ?? (portable || table==='essay_record' ? 0 : -1)) !== counts[table])) throw new Error('备份记录数量与清单不一致。')
    if (!records.profiles.length || records.profiles.filter(row => row.is_active === 1).length !== 1) throw new Error('备份缺少有效的本地档案。')
    const profileIds = new Set(records.profiles.map(row => row.uuid))
    if (!Array.isArray(categories) || categories.some(row=>!row || !profileIds.has(row.profile_id) || !Object.hasOwn(categoryModules,row.module) || typeof row.id!=='string' || !row.id.startsWith(row.module+':') || typeof row.name!=='string' || !row.name.trim() || row.name_key!==categoryKey(row.name) || ![0,1].includes(row.is_system) || !Number.isSafeInteger(row.sort) || !Number.isSafeInteger(row.created_at))) throw new Error('备份包含无效分类。')
    const allowedCategoryKeys = new Set([...profileIds].flatMap(id=>Object.keys(categoryModules).map(module=>'category_defaults:'+id+':'+module)))
    if (!Array.isArray(initializedCategories) || initializedCategories.some(key=>!allowedCategoryKeys.has(key))) throw new Error('备份包含无效分类设置。')
    const paths = photos.flatMap(manifestPaths)
    const includedPaths = [...files.keys()].filter(path => photoDirectoryPath.test(path))
    const referencedPaths = new Set(paths)
    if (modules.some(table => records[table].some(row => !profileIds.has(row.profile_id)))
      || photos.some(photo => !validPhotoFile(photo) || !profileIds.has(photo.profile_id))
      || referencedPaths.size !== paths.length || includedPaths.length !== meta.photo_files
      || (meta.photo_mode !== 'references' && includedPaths.length !== paths.length)
      || includedPaths.some(path => !referencedPaths.has(path) || files.get(path).uncompressedSize > photoMaxBytes)) {
      throw new Error('备份照片清单与文件不一致。')
    }
    return { meta, records, photos, zip, files, bindings, categories, initializedCategories }
  } catch (error) {
    await zip.close()
    throw error
  }
}

export async function backupPreview(blob: Blob) {
  const snapshot = await inspectBackup(blob)
  try { return snapshot.meta } finally { await snapshot.zip.close() }
}

export async function stageCloudSnapshot(id: string, staging: string) {
  const snapshot = await inspectBackup(await findBackup(id))
  try {
    const db = await memoryDatabase(await readEntry(snapshot.files.get('xingxuji.db'),maxDb))
    let bytes
    try { db.db.run('UPDATE photo_files SET original=NULL'); bytes = db.db.export() }
    finally { db.db.close() }
    const meta = { ...snapshot.meta,photo_mode:'references',photo_files:0,db_bytes:bytes.length,checksum:await hashSnapshotBytes(bytes) }
    const zip = new ZipWriter(await (await archiveFiles()).output(staging))
    try {
      await zip.add('xingxuji.db',new BlobReader(new Blob([bytes])),{level:1})
      await zip.add('meta.json',new TextReader(JSON.stringify(meta)),{level:0})
    } finally { await zip.close() }
  } finally { await snapshot.zip.close() }
}

export async function browseBackup(blob: Blob, filter = '', module?: ModuleName) {
  const snapshot = await inspectBackup(blob)
  try {
    const term = filter.trim().toLowerCase()
    return modules.filter(table => !['profiles','conflict_backup'].includes(table) && (!module || table === module))
      .flatMap(table => snapshot.records[table].filter(row => !row.deleted_at
          && (!term || row.data.toLowerCase().includes(term) || row.record_date?.includes(term)))
        .map(row => ({ table, uuid: row.uuid, date: row.record_date, summary: row.title ?? row.name ?? row.content?.slice(0, 70) ?? '无标题' })))
      .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 150)
  } finally { await snapshot.zip.close() }
}

async function restoreFiles(snapshot: Snapshot, photos: PhotoFile[]) {
  const files = await archiveFiles()
  for (const photo of photos) for (const path of manifestPaths(photo)) {
    if (snapshot.meta.photo_mode === 'references' && !snapshot.files.has(path)) continue
    const bytes = await readEntry(snapshot.files.get(path), path.endsWith('_thumb.webp') ? thumbnailOptions.maxBytes : photoMaxBytes)
    const header = new TextDecoder().decode(bytes.slice(0, 12))
    if (!header.startsWith('RIFF') || header.slice(8) !== 'WEBP') throw new Error('备份中包含损坏的照片。')
    await files.write(path, new Blob([bytes], { type: 'image/webp' }))
  }
}

async function insertManifest(tx, photo: PhotoFile) {
  await tx.execute('INSERT INTO photo_files(profile_id,kind,ref_id,uuid,original,thumbnail,thumb_dirty,deleted_at) VALUES(?,?,?,?,?,?,?,?)',
    [photo.profile_id, photo.kind, photo.ref_id, photo.uuid, photo.original, photo.thumbnail, photo.thumb_dirty, photo.deleted_at])
}

async function restorablePhotos(snapshot: Snapshot, chosen: PhotoFile[]) {
  const photos: PhotoFile[] = []
  for (const photo of chosen) {
    const paths = manifestPaths(photo)
    const available = path => Boolean(path && (snapshot.files.has(path)))
    const original = keepLocalPhotoOriginal && photo.original && (available(paths[0]) || await readBackupSize(paths[0])) ? photo.original : null
    const thumb = paths.at(-1)
    photos.push({ ...photo,original,thumb_dirty:available(thumb) || (thumb && await readBackupSize(thumb)) ? 1 : 0 })
  }
  return photos
}

async function replaceSnapshot(snapshot: Snapshot, rollback = false) {
  const db = await openArchiveDb()
  const files = await archiveFiles()
  const previous = await db.select<PhotoFile>('SELECT * FROM photo_files')
  const photos = await restorablePhotos(snapshot,snapshot.photos)
  await restoreFiles(snapshot, photos)
  await db.transaction(async tx => {
    await tx.execute('DELETE FROM sync_binding')
    await tx.execute('DELETE FROM categories')
    await tx.execute("DELETE FROM archive_meta WHERE key LIKE 'category_defaults:%'")
    for (const row of snapshot.categories) await tx.execute(insertCategory,categoryValues(row.profile_id,row))
    for (const key of snapshot.initializedCategories) await tx.execute('INSERT OR IGNORE INTO archive_meta(key,value) VALUES(?,?)',[key,'1'])
    await tx.execute('DELETE FROM photo_files')
    for (const table of modules) await tx.execute(`DELETE FROM ${table}`)
    for (const table of modules) {
      for (const row of snapshot.records[table]) await writeStored(tx, table, rollback ? row : { ...row, sync_state: 'local', base_version: null })
    }
    for (const photo of photos) await insertManifest(tx, photo)
    if (rollback) for (const row of snapshot.bindings) {
      await tx.execute('INSERT INTO sync_binding(profile_id,account_id,enabled,last_sync_at,cursor_time,cursor_id,last_error) VALUES (?,?,?,?,?,?,?)',
        [row.profile_id,row.account_id,row.enabled,row.last_sync_at,row.cursor_time,row.cursor_id,row.last_error])
    }
  })
  for (const [table, count] of Object.entries(snapshot.meta.counts)) {
    if (isModule(table) && (await db.select(`SELECT count(*) AS count FROM ${table}`))[0]?.count !== count) {
      throw new Error('恢复后的记录数量与清单不一致。')
    }
  }
  const retained = new Set(photos.flatMap(manifestPaths))
  for (const path of previous.filter(validPhotoFile).flatMap(manifestPaths)) if (!retained.has(path)) await files.remove(path)
  await restoreActiveArchive()
}

export async function restoreBackup(id: string, { confirmed = false } = {}) {
  return importBackups([await findBackup(id)], 'replace', confirmed)
}

async function mergeSnapshots(staged: Snapshot[]) {
  const db = await openArchiveDb()
  const profile = activeArchiveId.value
  const seen = new Map<ModuleName, Set<string>>()
  for (const table of modules) {
    seen.set(table, new Set((await db.select<{ uuid: string }>(`SELECT uuid FROM ${table}`)).map(row => row.uuid)))
  }
  const currentCategories=await db.select<Category>('SELECT id,module,name,name_key,is_system,sort,created_at FROM categories WHERE profile_id=?',[profile])
  const catalog=new Map(currentCategories.map(row=>[row.id,row]))
  const addedCategories:Category[]=[]
  const accepted: { table: ModuleName, row: StoredRow }[] = []
  const photos: PhotoFile[] = []
  let skipped = 0
  const diaryDays = new Set((await db.select<{ record_date: string }>(
    'SELECT record_date FROM diary_entry WHERE profile_id=? AND deleted_at IS NULL', [profile])).map(row => row.record_date))
  const checkins = new Set((await db.select<{ record_date: string, parent_uuid: string }>(
    'SELECT record_date,parent_uuid FROM habit_checkins WHERE profile_id=? AND deleted_at IS NULL', [profile])).map(row => row.parent_uuid + '/' + row.record_date))
  const state = await writeState(db, profile)
  for (const snapshot of staged) {
    const sourceProfile = snapshot.records.profiles.find(row => row.is_active === 1)?.uuid
    const categoryMap=new Map<string,string>()
    for (const row of snapshot.categories.filter(row=>row.profile_id===sourceProfile)) {
      const existing=catalog.get(row.id) ?? [...catalog.values()].find(item=>item.module===row.module&&item.name_key===row.name_key)
      categoryMap.set(row.id,existing?.id ?? row.id)
      if (!existing) {
        catalog.set(row.id,row)
        addedCategories.push(row)
      }
    }
    const added = new Set<string>()
    for (const table of modules) {
      if (table === 'profiles' || table === 'conflict_backup') continue
      for (const row of snapshot.records[table]) {
        if (row.profile_id !== sourceProfile) continue
        const known = seen.get(table)!
        const duplicates = known.has(row.uuid) || (table === 'diary_entry' && diaryDays.has(row.record_date!))
          || (table === 'habit_checkins' && checkins.has(row.parent_uuid + '/' + row.record_date))
        if (duplicates || row.deleted_at) {
          skipped++
          continue
        }
        known.add(row.uuid)
        if (table === 'diary_entry') diaryDays.add(row.record_date!)
        if (table === 'habit_checkins') checkins.add(row.parent_uuid + '/' + row.record_date)
        added.add(row.uuid)
        const entity=JSON.parse(row.data)
        if (entity.category_id && categoryMap.has(entity.category_id)) entity.category_id=categoryMap.get(entity.category_id)
        accepted.push({ table, row: { ...row, data:JSON.stringify(entity),profile_id: profile, recovered_at: stamp(), sync_state: state } })
      }
    }
    const selectedPhotos = await restorablePhotos(snapshot,snapshot.photos.filter(photo => !photo.deleted_at && added.has(photo.ref_id)))
    await restoreFiles(snapshot, selectedPhotos)
    photos.push(...selectedPhotos.map(photo => ({ ...photo, profile_id: profile })))
  }
  assertArchive(profile)
  await db.transaction(async tx => {
    for (const row of addedCategories) await tx.execute(insertCategory,categoryValues(profile,row))
    for (const { table, row } of accepted) await writeStored(tx, table, row)
    for (const photo of photos) await insertManifest(tx, photo)
  })
  await reloadLocalArchive()
  archiveChanged()
  window.dispatchEvent(new Event('xingxuji:categories-restored'))
  return { added: accepted.length, skipped, failed: 0 }
}

async function withRecovery<T>(job: () => Promise<T>) {
  const { pauseSync, queueSync } = await import('./sync')
  pauseSync()
  return runLocalWrite(async () => {
    const safety = await writeBackup({ preRestore: true, onProgress: () => {} })
    try { return await job() }
    catch (error) {
      const original = await inspectBackup(await findBackup(safety.id))
      try { await replaceSnapshot(original, true) }
      catch (rollback) { throw new Error(`恢复中断，自动回滚失败。可从备份 ${safety.id} 恢复。 ${rollback.message}`) }
      finally { await original.zip.close() }
      throw new Error(`恢复失败，已回滚。 ${error.message}`)
    }
  }).finally(queueSync)
}

export async function importBackups(blobs: Blob[], mode: 'replace' | 'merge', confirmed = false) {
  if ((mode === 'replace' && (!confirmed || blobs.length !== 1)) || (mode === 'merge' && (blobs.length < 1 || blobs.length > 2))) {
    throw new Error('请先选择恢复方式、文件并完成确认。')
  }
  const snapshots: Snapshot[] = []
  try {
    for (const blob of blobs) snapshots.push(await inspectBackup(blob))
    return await withRecovery(async () => {
      if (mode === 'merge') return mergeSnapshots(snapshots)
      await replaceSnapshot(snapshots[0])
      window.dispatchEvent(new Event('xingxuji:categories-restored'))
      return { added: Object.values(snapshots[0].meta.counts).reduce((sum, value) => sum + value, 0), skipped: 0, failed: 0 }
    })
  } finally { await Promise.allSettled(snapshots.map(snapshot => snapshot.zip.close())) }
}
