import { PAGE_SIZE } from '../../lib/paging.js'
import { appStore } from '../../stores/appStore.js'
import { notifyChanged } from '../../lib/recordChanges.js'
import { imageKitPhotoId } from '../../lib/imageKitIdentity.js'
import { publishTabEvent, startTabEvents } from '../../lib/tabEvents.js'
import { entryKinds, entryTables, modules, isModule, tableColumns, uuidPattern,
  type Change, type Entity, type ModuleName, type RecordRepository, type StoredRow } from '../types'
import { memoryDatabase, openArchiveDb } from './db'
import { parseRow, purgedRecord, purgedRecordData, sqlValue, stamp, toEntity, toStored } from './model'

import { active } from './activeArchive'

export { activeArchiveId } from './activeArchive'
export const entriesKey = 'xingxuji-demo-entries-v1'
export const diariesKey = 'xingxuji:diary-v1'
export const wishesKey = 'xingxuji:wishlist-v1'
export const profileKey = 'xingxuji:profile:demo'
const keys = [entriesKey, diariesKey, wishesKey, profileKey]
const ownedModules = modules.filter(table => table !== 'profiles' && table !== 'conflict_backup')
const keysByTable = {
  diary_entry: diariesKey, wishlist: wishesKey, wishlist_logs: wishesKey, profiles: profileKey,
}
const cache = new Map<ModuleName, StoredRow[]>()
let started: Promise<void>
let writes = Promise.resolve()
export const localArchiveReady = () => Boolean(active.value)
export const assertArchive = (id: string) => {
  if (!id || active.value !== id) throw new Error('当前档案已切换，请重新操作。')
}

export function runLocalWrite<T>(fn: () => Promise<T>): Promise<T> {
  const result = writes.then(fn)
  writes = result.then(() => {}, () => {})
  return result
}

export function archiveChanged(table?: ModuleName) {
  notifyChanged(table ? entryKinds[table] ?? table : undefined)
  window.dispatchEvent(new CustomEvent('xingxuji:archive'))
}

const changesAndroidReminders = (table: ModuleName) =>
  appStore.platform.mobileOS === 'android' && ['tasks', 'habit', 'habit_checkins'].includes(table)

async function refreshAfterReminderWrite(changed: boolean) {
  if (!changed) return
  const { flushAndroidReminderPlan } = await import('../../lib/localReminderRuntime.js')
  await flushAndroidReminderPlan()
}

export async function attachImageKitMetadata(job,asset) {
  const { scope:profile,kind,recordId,path } = job
  const { photoTables } = await import('./photoFiles')
  const table = photoTables[kind]
  if (!table || !uuidPattern.test(recordId) || !uuidPattern.test(profile)) return
  return runLocalWrite(async () => {
    if (profile !== active.value) throw new Error('当前档案已切换。')
    const db = await openArchiveDb()
    const [row] = await db.select<StoredRow>(`SELECT * FROM ${table} WHERE profile_id=? AND uuid=? AND deleted_at IS NULL`,
      [profile,recordId])
    if (!row) return
    const data = parseRow(row)
    const source = job.source?.path ?? path
    let caption = ''
    const artwork = Boolean(data.payload?.artwork_file && data.payload.artwork_file === source.split('/').at(-1))
    if (kind === 'wish-cover') {
      if (![source,path].includes(data.cover_path)) return
      data.cover_path = path
      data.cover_url = asset.url
      data.cover_file_id = asset.fileId
    } else {
      const field = kind === 'wish-log' ? 'image_urls' : 'images'
      const photo = (data[field] ?? data.payload?.images)?.find(photo=>[source,path].includes(photo?.path))
      if (!photo) return
      caption = photo.caption ?? ''
      Object.assign(photo,{ path,url:asset.url,fileId:asset.fileId })
      if (artwork) data.payload.artwork_file = path.split('/').at(-1)
    }
    const encoded = JSON.stringify(data)
    await db.execute(`UPDATE ${table} SET data=? WHERE profile_id=? AND uuid=? AND deleted_at IS NULL`,[encoded,profile,recordId])
    if (profile === active.value) {
      const cached = cache.get(table)?.find(record=>record.uuid === recordId && record.profile_id === profile)
      if (cached) cached.data = encoded
      archiveChanged(table)
    }
    return { caption,artwork }
  })
}
export const notifyMutation = () => {
  if (active.value) publishTabEvent('archive', active.value)
  window.dispatchEvent(new CustomEvent('xingxuji:archive-mutation'))
}

export function startLocalTabUpdates() {
  return startTabEvents(event => {
    if (event.type !== 'archive' || !event.owner || event.owner !== active.value) return
    void runLocalWrite(async () => {
      if (event.owner !== active.value) return
      await reloadLocalArchive(event.owner)
      archiveChanged()
    }).catch(() => {})
  })
}

export async function reloadLocalArchive(profile = active.value) {
  const db = await openArchiveDb()
  const data = await Promise.all(modules.filter(table => !['diary_entry','conflict_backup'].includes(table)).map(async table =>
    [table, await db.select<StoredRow>(
      `SELECT ${tableColumns(table).join(',')} FROM ${table} WHERE profile_id=? AND deleted_at IS NULL`, [profile])] as const))
  cache.clear()
  for (const [table, rows] of data) cache.set(table, rows)
}

export async function reloadLocalProfile(profile = active.value) {
  const db = await openArchiveDb()
  const rows = await db.select<StoredRow>(`SELECT ${tableColumns('profiles').join(',')} FROM profiles WHERE profile_id=? AND deleted_at IS NULL`, [profile])
  if (profile === active.value) cache.set('profiles', rows)
}

export async function migrateLegacyProfileAvatar(profile: string) {
  return runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    const [row] = await db.select<StoredRow>('SELECT * FROM profiles WHERE uuid=?',[profile])
    if (!row) return
    const fields = parseRow(row)
    if (!/^data:/.test(fields.avatar_url ?? '') && !fields.avatar_cloud_copy) return
    const { oldAvatarBlob,saveLocalAvatar } = await import('../../lib/avatarImage.js')
    const { newImageKitPhotoId } = await import('../../lib/imageKitIdentity.js')
    const blob = oldAvatarBlob(fields.avatar_url) ?? oldAvatarBlob(fields.avatar_cloud_copy)
    if (blob && !fields.avatar_local_path) fields.avatar_local_path = await saveLocalAvatar(profile,newImageKitPhotoId(),blob)
    if (/^data:/.test(fields.avatar_url ?? '')) fields.avatar_url = null
    delete fields.avatar_cloud_copy
    delete fields.avatar_cached_url
    assertArchive(profile)
    await db.execute('UPDATE profiles SET data=? WHERE uuid=?',[JSON.stringify(fields),profile])
    await reloadLocalProfile(profile)
  })
}

export async function restoreActiveArchive() {
  const [row] = await (await openArchiveDb()).select<{ uuid: string }>('SELECT uuid FROM profiles WHERE is_active=1')
  if (!row) throw new Error('备份中的档案无效。')
  await reloadLocalArchive(row.uuid)
  active.value = row.uuid
  archiveChanged()
}

function legacyArchive(): Promise<Uint8Array | null> {
  if (!globalThis.indexedDB) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('xingxuji-local-archive', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('files')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const read = db.transaction('files').objectStore('files').get('archive.sqlite')
      read.onsuccess = () => { db.close(); resolve(read.result ?? null) }
      read.onerror = () => { db.close(); reject(read.error) }
    }
  })
}

function rowsFromEnvelope(key: string, value: string, profile: string): { table: ModuleName, entity: Entity }[] {
  const input = JSON.parse(value)
  if (key === entriesKey) return input.filter(row => Object.hasOwn(entryTables, row.kind)).map(entity =>
    ({ table: entryTables[entity.kind], entity }))
  if (key === diariesKey) return input.map(entity => ({ table: 'diary_entry', entity }))
  if (key === wishesKey) return [
    ...input.wishes.map(entity => ({ table: 'wishlist', entity })),
    ...input.logs.map(entity => ({ table: 'wishlist_logs', entity })),
  ]
  return [{ table: 'profiles', entity: { ...input, id: profile } }]
}

export async function writeStored(connection, table: ModuleName, row: StoredRow) {
  const columns = tableColumns(table)
  const fields = columns.filter(column => column !== 'uuid')
  const sql = `INSERT INTO ${table}(${columns.join(',')}) VALUES(${columns.map(() => '?').join(',')})
    ON CONFLICT(uuid) DO UPDATE SET ${fields.map(column => `${column}=excluded.${column}`).join(',')}
    WHERE ${table}.profile_id=excluded.profile_id`
  await connection.execute(sql, columns.map(column => sqlValue(row[column])))
}

export function initializeLocalArchive() {
  if (!appStore.localArchive) return Promise.resolve()
  started ??= (async () => {
    const db = await openArchiveDb()
    const [current] = await db.select('SELECT uuid FROM profiles WHERE is_active=1')
    let profile = current?.uuid as string
    if (!profile) {
      const previous = await legacyArchive()
      const sql = previous ? await memoryDatabase(previous) : null
      profile = crypto.randomUUID()
      const oldData = new Map()
      try {
        for (const key of keys) {
          const value = sql?.select('SELECT value FROM archive_values WHERE key=?', [key])[0]?.value ?? localStorage.getItem(key)
          if (value != null) oldData.set(key, value)
        }
      } finally { sql?.db.close() }
      const rows = [...oldData].flatMap(([key, value]) => rowsFromEnvelope(key, value, profile))
      await db.transaction(async tx => {
        const [existing] = await tx.select<{uuid:string}>('SELECT uuid FROM profiles WHERE is_active=1')
        if (existing) { profile = existing.uuid; return }
        const previousProfile = rows.find(row => row.table === 'profiles')?.entity ?? {}
        const fields = { theme: 'light', duration_mode: 'smart', ...previousProfile, label: '我的档案', is_active: 1 }
        await writeStored(tx, 'profiles', toStored('profiles', profile, profile, fields, 'local', null, true))
        for (const { table, entity } of rows) {
          if (table !== 'profiles') await writeStored(tx, table,
            toStored(table, profile, uuidPattern.test(entity.id) ? entity.id : crypto.randomUUID(), entity, 'local', null, true))
        }
        await tx.execute('INSERT INTO archive_meta(key,value) VALUES (?,?)', ['legacy_photo_profile', profile])
      })
    }
    await reloadLocalArchive(profile)
    active.value = profile
  })()
  return started
}

export function readLegacyEnvelope(key: string): string | null {
  const rows = (table: ModuleName) => (cache.get(table) ?? []).map(row => toEntity(table, row))
  if (key === entriesKey) return JSON.stringify(Object.values(entryTables).flatMap(rows))
  if (key === diariesKey) return JSON.stringify(rows('diary_entry'))
  if (key === wishesKey) return JSON.stringify({ wishes: rows('wishlist'), logs: rows('wishlist_logs') })
  if (key === profileKey) return JSON.stringify(rows('profiles')[0] ?? null)
  return null
}

const keyTables = (key: string) => modules.filter(table => key === keysByTable[table] || (key === entriesKey && Object.hasOwn(entryKinds, table)))
export async function writeLegacyEnvelope(key: string, value: string, version?: { id:string, expected?:string }) {
  const profile = active.value
  const desired = rowsFromEnvelope(key, value, profile)
  const baseline = new Map(keyTables(key).map(table => [table, [...(cache.get(table) ?? [])]]))
  let reminderChanged = false
  await runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    await db.transaction(async tx => {
      const state = await writeState(tx, profile)
      const deletedAt = stamp()
      const latestByTable = new Map()
      for (const [table] of baseline) {
        const current = await tx.select<StoredRow>(
          `SELECT ${tableColumns(table).join(',')} FROM ${table} WHERE profile_id=?`,[profile])
        latestByTable.set(table,new Map(current.map(row => [row.uuid,row])))
      }
      for (const [table, before] of baseline) {
        const known = new Map(before.map(row => [row.uuid, row]))
        const latest = latestByTable.get(table) as Map<string,StoredRow>
        const sameTable = desired.filter(item => item.table === table)
        for (const { entity } of sameTable) {
          const uuid = table === 'profiles' ? profile : entity.id
          if (!uuidPattern.test(uuid)) throw new Error('记录标识无效。')
          const original = known.get(uuid)
          known.delete(uuid)
          const current = latest.get(uuid)
          const equal = original && stable(entity) === stable(toEntity(table, original))
          if (equal) continue
          // Apply only the fields changed by this editor to the latest row.
          if (original && current?.deleted_at) continue
          const baseline = original ? toEntity(table,original) : null
          const patch = baseline ? Object.fromEntries(Object.entries(entity).filter(([key,value]) =>
            key !== 'updated_at' && stable(value) !== stable(baseline[key]))) : entity
          if (baseline && !Object.keys(patch).length) continue
          const next = current ? { ...toEntity(table,current), ...patch } : entity
          const fields = table === 'profiles' ? { ...next, is_active: 1 } : next
          const previous = version?.id === uuid ? writtenAgainstRemote(state,current,version.expected) : current
          await writeStored(tx, table, toStored(table, profile, uuid, fields, state, previous))
          reminderChanged ||= changesAndroidReminders(table)
        }
        for (const row of known.values()) {
          const current = latest.get(row.uuid)
          if (!current || current.deleted_at) continue
          const versioned = version?.id === row.uuid ? writtenAgainstRemote(state,current,version.expected) : current
          await tx.execute(`UPDATE ${table} SET deleted_at=?,updated_at=?,sync_state=?,base_version=? WHERE uuid=? AND profile_id=?`,
            [deletedAt, stamp(current.updated_at), state, versioned?.base_version ?? null, row.uuid, profile])
          reminderChanged ||= changesAndroidReminders(table)
        }
      }
    })
    await reloadLocalArchive()
    notifyMutation()
  })
  await refreshAfterReminderWrite(reminderChanged)
}

function stable(data: unknown): string | undefined {
  return JSON.stringify(data, (_, value) => value && !Array.isArray(value) && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
    : value)
}

export async function writeState(db, profile: string) {
  const [binding] = await db.select('SELECT enabled FROM sync_binding WHERE profile_id=?', [profile])
  return binding?.enabled === 1 ? 'dirty' : 'local'
}

function writtenAgainstRemote(state:string, row:StoredRow|undefined, expected?:string|null) {
  if (state !== 'dirty' || !row || row.sync_state !== 'synced' || !expected ||
      expected === row.updated_at || !Number.isFinite(Date.parse(expected))) return row
  return { ...row, base_version: expected }
}

export async function patchLocalProfile(profile: string, patch: Entity, expected?:string) {
  return runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    const saved = await db.transaction(async tx => {
      const [current] = await tx.select<StoredRow>(`SELECT ${tableColumns('profiles').join(',')} FROM profiles WHERE uuid=?`,[profile])
      if (!current) throw new Error('找不到当前档案。')
      const state = await writeState(tx,profile)
      const fields = { ...toEntity('profiles',current), ...patch }
      const queued = Array.isArray(fields.profile_sync_fields) ? fields.profile_sync_fields : []
      fields.profile_sync_fields = [...new Set([...queued, ...Object.keys(patch)])]
      if (Object.hasOwn(patch,'avatar_url')) {
        const [bound] = state === 'dirty' ? await tx.select('SELECT account_id FROM sync_binding WHERE profile_id=? AND enabled=1',[profile]) : []
        fields.avatar_sync_owner = bound?.account_id ?? null
        delete fields.avatar_cached_url
        delete fields.avatar_cloud_copy
        delete fields.avatar_cloud_owner
      }
      const row = toStored('profiles',profile,profile,fields,state,writtenAgainstRemote(state,current,expected))
      await writeStored(tx,'profiles',row)
      return toEntity('profiles',row)
    })
    await reloadLocalProfile(profile)
    archiveChanged('profiles')
    notifyMutation()
    window.dispatchEvent(new Event('xingxuji:profile-mutation'))
    return saved
  })
}

export async function readLocalDiary(day: string) {
  const [row] = await (await openArchiveDb()).select<StoredRow>(
    `SELECT ${tableColumns('diary_entry').join(',')} FROM diary_entry WHERE profile_id=? AND record_date=? AND deleted_at IS NULL`,
    [active.value,day])
  return row ? toEntity('diary_entry',row) : null
}

export async function changeLocalDiary(profile: string, day: string, change: (previous: Entity | null) => Entity, expected?:string|null) {
  return runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    const result = await db.transaction(async tx => {
      const [row] = await tx.select<StoredRow>(
        `SELECT ${tableColumns('diary_entry').join(',')} FROM diary_entry WHERE profile_id=? AND record_date=? AND deleted_at IS NULL`,
        [profile,day])
      const previous = row ? toEntity('diary_entry',row) : null
      const state = await writeState(tx,profile)
      const input = change(previous)
      const saved = toStored('diary_entry',profile,input.id,{...input,entry_date:day},state,writtenAgainstRemote(state,row,expected))
      await writeStored(tx,'diary_entry',saved)
      return { previous,saved:toEntity('diary_entry',saved) }
    })
    archiveChanged('diary_entry')
    notifyMutation()
    return result
  })
}

export async function listArchives() {
  const db = await openArchiveDb()
  return db.select('SELECT uuid,label,nickname,is_active FROM profiles WHERE deleted_at IS NULL ORDER BY created_at,uuid')
}

export async function activateArchive(id: string) {
  await runLocalWrite(async () => {
    const db = await openArchiveDb()
    if (!(await db.select('SELECT 1 FROM profiles WHERE uuid=? AND deleted_at IS NULL', [id])).length) {
      throw new Error('找不到该档案。')
    }
    await db.transaction(async tx => {
      await tx.execute('UPDATE profiles SET is_active=0 WHERE is_active=1')
      await tx.execute('UPDATE profiles SET is_active=1 WHERE uuid=?', [id])
    })
    await reloadLocalArchive(id)
    active.value = id
    archiveChanged()
  })
}

export async function createArchive(label: string) {
  const name = label.trim()
  if (!name || name.length > 40) throw new Error('档案名称需为 1–40 个字。')
  const uuid = crypto.randomUUID()
  await runLocalWrite(async () => {
    const db = await openArchiveDb()
    await writeStored(db, 'profiles', toStored('profiles', uuid, uuid, { label: name, theme: 'light', is_active: 0 }, 'local'))
  })
  await activateArchive(uuid)
  return uuid
}

async function lookup(id: string, deleted = false) {
  if (!uuidPattern.test(id)) return null
  const db = await openArchiveDb()
  const profile = active.value
  for (const table of ownedModules) {
    const [row] = await db.select<StoredRow>(`SELECT ${tableColumns(table).join(',')} FROM ${table}
      WHERE uuid=? AND profile_id=? AND deleted_at IS ${deleted ? 'NOT ' : ''}NULL AND data<>?`,
      [id, profile, purgedRecordData])
    if (row) return { table, row }
  }
  return null
}

async function addChange(change: Change, profile: string) {
  const saved = await runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    const { table, row } = change
    row.sync_state = await writeState(db, profile)
    await writeStored(db, table, row)
    await reloadLocalArchive()
    archiveChanged(table)
    notifyMutation()
    return toEntity(table, row)
  })
  await refreshAfterReminderWrite(changesAndroidReminders(change.table))
  return saved
}

export const localRepository: RecordRepository = {
  async listRecords(table, { archived = false, limit = PAGE_SIZE, offset = 0 } = {}) {
    if (!isModule(table)) throw new Error('未知记录模块。')
    const db = await openArchiveDb()
    const rows = await db.select<StoredRow>(`SELECT ${tableColumns(table).join(',')} FROM ${table} WHERE profile_id=? AND deleted_at IS NULL AND is_archived=?
      ORDER BY record_date DESC,created_at DESC,uuid LIMIT ? OFFSET ?`, [active.value, +archived,
      Math.min(200, Math.max(1, Math.trunc(limit) || PAGE_SIZE)), Math.max(0, Math.trunc(offset) || 0)])
    return rows.map(row => toEntity(table, row))
  },
  async getRecord(id) {
    const found = await lookup(id)
    return found && toEntity(found.table, found.row)
  },
  async addRecord(table, data) {
    if (!isModule(table) || !ownedModules.includes(table)) throw new Error('未知记录模块。')
    const profile = active.value
    const uuid = crypto.randomUUID()
    return addChange({ table, row: toStored(table, profile, uuid, data, 'local') }, profile)
  },
  async updateRecord(id, patch) {
    const profile = active.value
    const found = await lookup(id)
    if (!found) throw new Error('找不到记录。')
    const { table } = found
    const updated = await runLocalWrite(async () => {
      assertArchive(profile)
      const db = await openArchiveDb()
      const saved = await db.transaction(async tx => {
        const [row] = await tx.select<StoredRow>(`SELECT ${tableColumns(table).join(',')} FROM ${table}
          WHERE uuid=? AND profile_id=? AND deleted_at IS NULL`,[id,profile])
        if (!row) throw new Error('记录已经删除。')
        const state = await writeState(tx,profile)
        const { expectedUpdatedAt, ...fields } = patch
        const previous = writtenAgainstRemote(state,row,expectedUpdatedAt)
        const changed = toStored(table,profile,id,{ ...toEntity(table,row), ...fields },state,previous)
        await writeStored(tx,table,changed)
        return toEntity(table,changed)
      })
      await reloadLocalArchive()
      archiveChanged(table)
      notifyMutation()
      return saved
    })
    await refreshAfterReminderWrite(changesAndroidReminders(table))
    return updated
  },
  async removeRecord(id) {
    const profile = active.value
    const found = await lookup(id)
    if (!found) throw new Error('找不到记录。')
    await changeDeletion(found, profile, true)
    const { photoTables,reconcilePhotoTrash } = await import('./photoFiles')
    const kind = Object.keys(photoTables).find(key=>photoTables[key] === found.table)
    if (kind && profile === active.value) {
      const entity = parseRow(found.row)
      const photos = found.table === 'wishlist' ? [{ path:entity.cover_path }] : entity.images ?? entity.image_urls ?? []
      const assets = photos.filter(photo=>imageKitPhotoId(photo?.path))
      if (assets.length) await (await import('../../lib/photos.js')).discardRecordPhotos(kind,id,assets)
    }
    await reconcilePhotoTrash(profile)
  },
  async restoreRecord(id) {
    const profile = active.value
    const found = await lookup(id, true)
    if (!found) throw new Error('找不到回收站记录。')
    await changeDeletion(found, profile, false)
    await (await import('./photoFiles')).reconcilePhotoTrash(profile)
  },
  async statSummary({ from = '0001-01-01', to = '9999-12-31' } = {}) {
    const db = await openArchiveDb()
    const profile = active.value
    const result = await Promise.all(ownedModules.map(async table => [table, (await db.select(
      `SELECT count(*) AS count,coalesce(sum(duration_sec),0) AS seconds FROM ${table}
       WHERE profile_id=? AND deleted_at IS NULL AND is_archived=0 AND record_date BETWEEN ? AND ?`, [profile, from, to]))[0]]))
    return Object.fromEntries(result)
  },
}

export async function removeArchivedFocus(id: string) {
  const profile = active.value
  const found = await lookup(id)
  if (found?.table !== 'study_record' || !found.row.is_archived) throw new Error('请先归档该专注记录。')
  await changeDeletion(found, profile, true)
}

async function changeDeletion({ table, row }: Change, profile: string, remove: boolean) {
  await runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    const state = await writeState(db, profile)
    const next = stamp(row.updated_at)
    const child = table === 'habit' ? 'habit_checkins' : table === 'wishlist' ? 'wishlist_logs' : null
    await db.transaction(async tx => {
      if (remove && table === 'study_record') {
        const [current] = await tx.select('SELECT 1 FROM study_record WHERE profile_id=? AND uuid=? AND is_archived=1 AND deleted_at IS NULL AND updated_at=?', [profile, row.uuid, row.updated_at])
        if (!current) throw new Error('专注记录已变更，请刷新后重试。')
      }
      const condition = remove ? 'deleted_at IS NULL' : 'deleted_at=? AND data<>?'
      const expected = remove ? [] : [row.deleted_at, purgedRecordData]
      await tx.execute(`UPDATE ${table} SET deleted_at=?,updated_at=?,sync_state=? WHERE uuid=? AND profile_id=? AND ${condition}`,
        [remove ? next : null, next, state, row.uuid, profile, ...expected])
      if (child) await tx.execute(`UPDATE ${child} SET deleted_at=?,updated_at=?,sync_state=? WHERE parent_uuid=? AND profile_id=? AND ${condition}`,
        [remove ? next : null, next, state, row.uuid, profile, ...expected])
    })
    await reloadLocalArchive()
    archiveChanged(table)
    notifyMutation()
  })
  await refreshAfterReminderWrite(changesAndroidReminders(table))
}

export async function listTrash() {
  const db = await openArchiveDb()
  const profile = active.value
  const from = new Date(Date.now() - 30 * 86400000).toISOString()
  const groups = await Promise.all(ownedModules.map(async table => ({ table, rows: await db.select<StoredRow>(
    `SELECT * FROM ${table} WHERE profile_id=? AND deleted_at>=? AND data<>? ORDER BY deleted_at DESC,uuid`, [profile, from, purgedRecordData]) })))
  return groups.filter(group => group.rows.length)
}

type TrashSelection = Pick<StoredRow, 'uuid' | 'deleted_at'> & { table: ModuleName }

export async function purgeTrash(selection: TrashSelection[], profile = active.value) {
  const removed = await runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    const count = await db.transaction(async tx => {
      const state = await writeState(tx, profile)
      const targets = new Map<string, Change>()
      const include = (table: ModuleName, row: StoredRow) => targets.set(`${table}:${row.uuid}`, { table, row })
      for (const { table, uuid, deleted_at } of selection) {
        if (!ownedModules.includes(table) || !uuidPattern.test(uuid) || !deleted_at) continue
        const [row] = await tx.select<StoredRow>(
          `SELECT * FROM ${table} WHERE profile_id=? AND uuid=? AND deleted_at=? AND data<>?`,
          [profile, uuid, deleted_at, purgedRecordData])
        if (!row) continue
        include(table, row)
        const child = table === 'habit' ? 'habit_checkins' : table === 'wishlist' ? 'wishlist_logs' : null
        if (!child) continue
        const children = await tx.select<StoredRow>(
          `SELECT * FROM ${child} WHERE profile_id=? AND parent_uuid=? AND deleted_at IS NOT NULL AND data<>?`,
          [profile, row.uuid, purgedRecordData])
        for (const related of children) include(child, related)
      }
      for (const { table, row } of targets.values()) {
        // Keep the version and deletion marker for offline sync, without the original content.
        await writeStored(tx, table, purgedRecord({ ...row, updated_at: stamp(row.updated_at), sync_state: state }))
      }
      return targets.size
    })
    if (count) notifyMutation()
    return count
  })
  await (await import('./photoFiles')).reconcilePhotoTrash(profile)
  if (removed) await cleanupTrash(profile)
  return removed
}

export async function cleanupTrash(profile = active.value) {
  const db = await openArchiveDb()
  const before = new Date(Date.now() - 30 * 86400000).toISOString()
  await db.transaction(async tx => {
    for (const table of ownedModules) {
      await tx.execute(`DELETE FROM ${table} WHERE profile_id=? AND deleted_at IS NOT NULL AND
        (deleted_at<? OR (data=? AND sync_state='local')) AND
        (data<>? OR NOT EXISTS(SELECT 1 FROM photo_files p WHERE p.profile_id=${table}.profile_id AND p.ref_id=${table}.uuid)) AND
        (sync_state='synced' OR (sync_state='local' AND NOT EXISTS(
          SELECT 1 FROM sync_binding b WHERE b.profile_id=${table}.profile_id)))`, [profile,before,purgedRecordData,purgedRecordData])
    }
  })
}
