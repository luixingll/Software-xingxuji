import { readonly, ref, shallowRef, watch } from 'vue'
import { appStore } from '../../stores/appStore.js'
import { archiveCloudSession, suspendArchiveCloud } from '../../lib/supabase.js'
import { nativeActive } from '../../utils/nativeLifecycle.js'
import { openArchiveDb } from './db'
import { activeArchiveId, archiveChanged, assertArchive, reloadLocalArchive, runLocalWrite, writeState, writeStored } from './index'
import { parseRow, purgedRecord, purgedRecordData, stamp, toStored } from './model'
import { photoBlob, photoTables, reconcilePhotoTrash, savePhotoFile, type PhotoFile } from './photoFiles'
import { archiveFiles } from './platformFiles'
import { downloadThumbnail, isMissingThumbnail, uploadThumbnail } from '../../lib/photoThumbnails.js'
import { cloudModules, entryKinds, isModule, uuidPattern, tableColumns, type Entity, type ModuleName, type StoredRow } from '../types'

type Binding = { profile_id: string, account_id: string, enabled: number, last_sync_at: string | null,
  cursor_time: string | null, cursor_id: string | null, last_error: string | null }
type Remote = { entity: ModuleName, uuid: string, version_at: string, changed_at: string, deleted_at: string | null, payload: Entity, superseded?: Remote }
const order = ['habit','habit_checkins','tasks','profiles','wishlist','contacts','study_record','book_record','sport_record','movie_record',
  'travel_record','social_record','essay_record','diary_entry','events','wishlist_logs'] as ModuleName[]
const running = ref(false)
export const syncingArchive = readonly(running)
export const currentSyncConflict = shallowRef<Awaited<ReturnType<typeof readPendingDecision>>>(null)
let task: Promise<void> | null = null
let requested = false
let runToken = 0
let foregroundSync = 0
let retryTimer
let deferredConflict = ''

const check = result => {
  if (result.error) throw new Error(result.error.message)
  return result.data
}
const rowRejected = error => /^(?:22|23)[0-9A-Z]{3}$/.test(error?.code ?? '') || error?.code === 'P0001'
function precision(value: string) {
  const millis = Date.parse(value)
  const extra = +(value.match(/\.(\d{3})(\d+)/)?.[2].slice(0, 3).padEnd(3, '0') || 0)
  return millis * 1000 + extra
}
const compare = (a, b) => Math.sign(precision(a) - precision(b))

async function binding(profile = activeArchiveId.value) {
  const [row] = await (await openArchiveDb()).select<Binding>('SELECT * FROM sync_binding WHERE profile_id=?', [profile])
  return row
}

export async function syncStatus() {
  const profile = activeArchiveId.value
  const current = await binding(profile)
  const db = await openArchiveDb()
  const queue = await db.select<{ count: number }>(cloudModules.map(table =>
    `SELECT count(*) AS count FROM ${table} WHERE profile_id=? AND sync_state='dirty'`).join(' UNION ALL '), cloudModules.map(() => profile))
  const [photos] = await db.select<{ count: number }>('SELECT count(*) AS count FROM photo_files WHERE profile_id=? AND thumb_dirty=1 AND deleted_at IS NULL', [profile])
  return { enabled: current?.enabled === 1, lastSync: current?.last_sync_at ?? null, error: current?.last_error ?? '',
    pending: queue.reduce((sum, row) => sum + row.count, 0) + (current?.enabled ? photos.count : 0) }
}

export async function planSync() {
  const { client, user } = await archiveCloudSession()
  const profile = activeArchiveId.value
  const existing = await binding(profile)
  if (existing && existing.account_id !== user.id) throw new Error('这个档案已绑定其他云账号。请切换档案后再试。')
  const anyCloud = check(await client.from('archive_sync_records').select('uuid').neq('entity','profiles').is('deleted_at',null).limit(1)).length
  const db = await openArchiveDb()
  const anyLocal = (await db.select(order.filter(table => table !== 'profiles').map(table =>
    `SELECT 1 FROM ${table} WHERE profile_id=? AND deleted_at IS NULL`).join(' UNION ALL ') + ' LIMIT 1',
    order.filter(table => table !== 'profiles').map(() => profile))).length
  assertArchive(profile)
  return { profile, account: user.id, cloud: Boolean(anyCloud), local: Boolean(anyLocal), existing: Boolean(existing) }
}

export async function enableSync(plan: Awaited<ReturnType<typeof planSync>>) {
  assertArchive(plan.profile)
  if (!plan.existing && plan.cloud && plan.local) await (await import('./backups')).backupNow({ preRestore: true })
  const { user } = await archiveCloudSession()
  if (user.id !== plan.account) throw new Error('云账号已变化，请重新确认。')
  await runLocalWrite(async () => {
    assertArchive(plan.profile)
    const db = await openArchiveDb()
    await db.transaction(async tx => {
      await tx.execute(`INSERT INTO sync_binding(profile_id,account_id,enabled) VALUES(?,?,1)
        ON CONFLICT(profile_id) DO UPDATE SET enabled=1,last_error=NULL
        WHERE account_id=excluded.account_id`, [plan.profile, plan.account])
      for (const table of cloudModules) {
        if (table === 'profiles' && plan.cloud && !plan.existing && !plan.local) continue
        await tx.execute(`UPDATE ${table} SET sync_state='dirty' WHERE profile_id=? AND sync_state='local'`, [plan.profile])
      }
    })
    await reloadLocalArchive()
  })
  window.dispatchEvent(new Event('xingxuji:notification-binding'))
  try { await syncNow(); return { synced: true } }
  catch { return { synced: false } }
}

export async function disableSync() {
  const profile = activeArchiveId.value
  const current = await binding(profile)
  let wechatPaused = true
  if (current?.enabled) {
    try {
      const { client, user } = await archiveCloudSession()
      if (user.id!==current.account_id) throw Error('云账号已变化')
      const { invokeNotify } = await import('../../lib/notifications.js')
      await invokeNotify(client,{action:'settings',patch:{wechat_enabled:false}})
    } catch { wechatPaused = false }
  }
  assertArchive(profile)
  stop()
  await runLocalWrite(async () => {
    const db = await openArchiveDb()
    await db.execute('UPDATE sync_binding SET enabled=0,last_error=NULL WHERE profile_id=?', [profile])
  })
  currentSyncConflict.value = null
  window.dispatchEvent(new Event('xingxuji:notification-binding'))
  return { wechatPaused }
}

function stop() {
  runToken++
  requested = false
  clearTimeout(retryTimer)
  suspendArchiveCloud()
}
export const pauseSync = stop

const assertRun = (profile: string, token: number) => {
  assertArchive(profile)
  if (token !== runToken) throw new DOMException('云同步已暂停。', 'AbortError')
}

function references(table: ModuleName, row: Entity) {
  if (table === 'wishlist') return [{ path: row.cover_path }]
  return row.images ?? row.image_urls ?? row.payload?.images ?? []
}

function stripLocalMedia(table: ModuleName, row: StoredRow) {
  const data = parseRow(row)
  if (table === 'profiles') {
    delete data.avatar_url
    delete data.role
    delete data.label
    delete data.is_active
  }
  const slim = photos => Array.isArray(photos) ? photos.map(photo => typeof photo?.path === 'string'
    ? { path: photo.path, url: '', caption: photo.caption ?? '' }
    : { url: photo?.url ?? '', path: null, caption: photo?.caption ?? '' }) : []
  if (data.images) data.images = slim(data.images)
  if (data.image_urls) data.image_urls = slim(data.image_urls)
  if (data.cover_path) data.cover_url = ''
  return data
}

function incomingData(table: ModuleName, payload: Entity, local?: StoredRow) {
  const result = { ...payload }
  if (table === 'profiles') {
    const previous = local ? parseRow(local) : {}
    delete result.role
    return { ...result, label: previous.label ?? '我的档案', is_active: 1,
      avatar_url: previous.avatar_url ?? null }
  }
  const photos = list => Array.isArray(list) ? list.map(photo => {
    if (!photo?.path) return photo
    const [, id, name] = photo.path.split('/')
    return { path: `demo/${id}/${name}`, url: '', caption: photo.caption ?? '' }
  }) : []
  if (result.images) result.images = photos(result.images)
  if (result.image_urls) result.image_urls = photos(result.image_urls)
  if (result.cover_path) {
    const [, id, filename] = result.cover_path.split('/')
    result.cover_path = `demo/${id}/${filename}`
    result.cover_url = null
  }
  return result
}

async function conflict(tx, profile, table, rowId, source, row) {
  const uuid = crypto.randomUUID()
  const stored = toStored('conflict_backup', profile, uuid, {
    record_uuid: rowId, entity: table, source, version: row,
  }, 'local')
  await writeStored(tx, 'conflict_backup', stored)
}

async function rememberPending(tx, profile, table, local, remote) {
  const [pending] = await tx.select<StoredRow>(
    "SELECT " + tableColumns('conflict_backup').join(',') +
    " FROM conflict_backup WHERE profile_id=? AND entity=? AND record_uuid=? AND source='decision' AND deleted_at IS NULL",
    [profile,table,local.uuid])
  const id = pending?.uuid ?? crypto.randomUUID()
  const row = toStored('conflict_backup',profile,id,{entity:table,record_uuid:local.uuid,source:'decision',
    version:local,remote},'local',pending)
  await writeStored(tx,'conflict_backup',row)
}

async function applyRemote(remote: Remote, profile: string, token: number, sent?: StoredRow, rejected = false) {
  if (!remote || !isModule(remote.entity) || !order.includes(remote.entity) || !uuidPattern.test(remote.uuid)) {
    throw new Error('服务端返回的同步记录无效。')
  }
  const table = remote.entity
  const uuid = table === 'profiles' ? profile : remote.uuid
  const db = await openArchiveDb()
  await db.transaction(async tx => {
    assertRun(profile, token)
    const [local] = await tx.select<StoredRow>(`SELECT * FROM ${table} WHERE uuid=?`, [uuid])
    if (local && local.profile_id !== profile) throw new Error('该记录已经属于另一个本地档案。')
    const remotePurged = Boolean(remote.deleted_at && remote.payload.archive_purged === true)
    if (local?.data === purgedRecordData && remote.deleted_at && !remotePurged) {
      // An earlier soft delete may have reached the cloud while the local purge was queued.
      if (local.sync_state === 'dirty' && (!local.base_version || compare(remote.version_at,local.base_version) > 0)) {
        await tx.execute(`UPDATE ${table} SET base_version=? WHERE uuid=? AND profile_id=?`,[remote.version_at,uuid,profile])
        requested = true
      }
      return
    }
    if (local) {
      if (sent && !rejected && compare(local.updated_at,sent.updated_at) > 0) {
        await tx.execute(`UPDATE ${table} SET base_version=? WHERE uuid=? AND profile_id=?`,[remote.version_at,uuid,profile])
        return
      }
      if (rejected || (!sent && local.sync_state === 'dirty' && compare(remote.version_at,local.updated_at) !== 0
          && (!local.base_version || compare(remote.version_at,local.base_version) > 0))) {
        await rememberPending(tx,profile,table,local,remote)
        return
      }
      const freshness = compare(remote.version_at, local.updated_at)
      const sameDeletion = Boolean(remote.deleted_at) === Boolean(local.deleted_at)
      if ((!sent && freshness < 0) || (freshness === 0 && !remote.deleted_at && local.deleted_at)) return
      if (freshness === 0 && sameDeletion && (sent?.updated_at === local.updated_at || local.sync_state === 'synced')) {
        if (sent && remote.superseded) {
          const older = remote.superseded
          const lost = toStored(table, profile, uuid, { ...incomingData(table, older.payload, local), updated_at: older.version_at }, 'synced', null, true)
          await conflict(tx, profile, table, uuid, 'cloud', { ...lost, deleted_at: older.deleted_at })
        }
        await tx.execute(`UPDATE ${table} SET sync_state='synced',base_version=? WHERE uuid=? AND profile_id=?`, [remote.version_at, uuid, profile])
        return
      }
      if (local.sync_state === 'dirty' || local.sync_state === 'local') {
        if (freshness > 0 || !sameDeletion || JSON.stringify(stripLocalMedia(table, local)) !== JSON.stringify(remote.payload)) {
          await conflict(tx, profile, table, uuid, 'local', local)
        }
      }
    }
    const entity = incomingData(table, remote.payload, local)
    const row = toStored(table, profile, uuid, { ...entity, updated_at: remote.version_at }, 'synced', local, true)
    row.updated_at = remote.version_at
    row.base_version = remote.version_at
    row.deleted_at = remote.deleted_at
    await writeStored(tx, table, remotePurged ? purgedRecord(row) : row)
  })
}

async function pushThumbnails(client, account, profile, token) {
  const db = await openArchiveDb()
  const files = await archiveFiles()
  const local = await db.select<PhotoFile>('SELECT * FROM photo_files WHERE profile_id=? AND thumb_dirty=1 AND deleted_at IS NULL', [profile])
  let failed = 0
  for (const file of local) {
    assertRun(profile, token)
    try {
      if (!file.thumbnail?.endsWith(`/${file.uuid}_thumb.webp`)) throw Error('照片缩略图路径无效。')
      const path = `demo/${file.ref_id}/${file.uuid}.webp`
      let blob = await files.read(file.thumbnail)
      if (!blob && file.original?.endsWith(`/${file.uuid}_origin.webp`)) {
        const origin = await photoBlob(file.kind,path)
        if (origin) { await savePhotoFile(file.kind,path,origin,false,profile); blob = await files.read(file.thumbnail) }
      }
      check(await uploadThumbnail(client,account,path,blob,true))
      assertRun(profile, token)
      check(await client.rpc('repair_archive_photo_projection',{p_entity:photoTables[file.kind],p_uuid:file.ref_id,p_path:path}))
      await db.execute('UPDATE photo_files SET thumb_dirty=0 WHERE profile_id=? AND kind=? AND uuid=?', [profile,file.kind,file.uuid])
    } catch {
      assertRun(profile, token)
      failed++
    }
  }
  return failed
}

async function pullThumbnails(client, account, profile, token) {
  const db = await openArchiveDb()
  const files = await archiveFiles()
  let failed = 0
  for (const [kind, table] of Object.entries(photoTables)) {
    const sources = await db.select<StoredRow>(`SELECT * FROM ${table} WHERE profile_id=? AND deleted_at IS NULL AND sync_state='synced'`, [profile])
    for (const row of sources) for (const { path } of references(table, parseRow(row))) {
      assertRun(profile, token)
      const name = typeof path === 'string' ? path.split('/').at(-1)?.replace(/\.webp$/, '') : null
      if (!name || !uuidPattern.test(name)) continue
      try {
        const [existing] = await db.select<PhotoFile>('SELECT * FROM photo_files WHERE profile_id=? AND kind=? AND uuid=?',[profile,kind,name])
        if (existing && (existing.deleted_at || await files.read(existing.thumbnail))) continue
        const result = await downloadThumbnail(client,account,path)
        if (result.error && isMissingThumbnail(result.error)) continue
        const thumb = check(result)
        assertRun(profile,token)
        await savePhotoFile(kind,path,thumb,true,profile)
      } catch {
        assertRun(profile,token)
        failed++
      }
    }
  }
  return failed
}

export function syncNow(): Promise<void> {
  if (task) { requested = true; return task }
  const profile = activeArchiveId.value
  const token = runToken
  task = (async () => {
    const current = await binding(profile)
    if (!current?.enabled) return
    assertRun(profile, token)
    running.value = true
    const db = await openArchiveDb()
    try {
      if (navigator.onLine === false) throw new Error('当前离线，联网后会重试。')
      const { client, user } = await archiveCloudSession()
      if (user.id !== current.account_id) throw new Error('登录账号与当前档案绑定不一致。')
      const uploadsFailed = await pushThumbnails(client, user.id, profile, token)
      let deferred = 0
      for (const table of order) {
        const rows = await db.select<StoredRow>(`SELECT * FROM ${table} WHERE profile_id=? AND sync_state='dirty'
          AND NOT EXISTS (SELECT 1 FROM conflict_backup c WHERE c.profile_id=${table}.profile_id
            AND c.entity=? AND c.record_uuid=${table}.uuid AND c.source='decision' AND c.deleted_at IS NULL)
          ORDER BY updated_at,uuid`, [profile,table])
        for (const record of rows) {
          assertRun(profile, token)
          const response = await client.rpc('push_archive_change_checked', {
            p_entity: table, p_uuid: record.uuid, p_version_at: record.updated_at, p_deleted_at: record.deleted_at,
            p_payload: stripLocalMedia(table, record), p_base_at: record.base_version,
          })
          // A row constraint or validation error leaves this item dirty, but must
          // not prevent independent reminder records from reaching the cloud.
          if (rowRejected(response.error)) { deferred++; continue }
          const result = check(response) as { conflict: boolean, record: Remote }
          await runLocalWrite(() => applyRemote(result.record, profile, token, record, result.conflict))
        }
      }
      let time = current.cursor_time
      let [entity, id] = (current.cursor_id ?? ':').split(':')
      for (;;) {
        assertRun(profile, token)
        const page = check(await client.rpc('pull_archive_changes_v2', {
          p_after_at: time, p_after_entity: entity || null, p_after_uuid: id || null, p_limit: 100,
        })) as Remote[]
        if (!page.length) break
        await runLocalWrite(async () => {
          for (const row of page) await applyRemote(row, profile, token)
          const last = page.at(-1)!
          time = last.changed_at
          entity = last.entity
          id = last.uuid
          await db.execute('UPDATE sync_binding SET cursor_time=?,cursor_id=? WHERE profile_id=?', [time, entity + ':' + id, profile])
        })
        if (page.length < 100) break
      }
      assertRun(profile, token)
      await reconcilePhotoTrash(profile)
      const downloadsFailed = await pullThumbnails(client, user.id, profile, token)
      assertRun(profile, token)
      if (uploadsFailed || downloadsFailed) throw new Error(`有 ${uploadsFailed + downloadsFailed} 张缩略图待重试。本机原图仍保留。`)
      if (deferred) throw new Error(`有 ${deferred} 条记录未通过云端校验，已保留在本机，可在编辑后重试同步。`)
      await db.execute('UPDATE sync_binding SET last_sync_at=?,last_error=NULL WHERE profile_id=?', [stamp(), profile])
    } catch (error) {
      if (token !== runToken || activeArchiveId.value !== profile) return
      await db.execute('UPDATE sync_binding SET last_error=? WHERE profile_id=?', [String(error.message || '云同步失败，请重试。'), profile])
      throw error
    } finally {
      if (token === runToken && activeArchiveId.value === profile) {
        await reloadLocalArchive(profile)
        archiveChanged()
        if (!currentSyncConflict.value) await openSyncDecision().catch(() => {})
      }
    }
  })().finally(() => {
    task = null
    running.value = false
    if (requested) {
      requested = false
      queueSync()
    }
  })
  return task
}

export function queueSync() {
  clearTimeout(retryTimer)
  retryTimer = setTimeout(() => void syncNow().catch(() => {}), 1000)
}

export function startSync() {
  if (!appStore.localArchive || appStore.direct) return () => {}
  const onOnline = () => { if (navigator.onLine) queueSync() }
  const onVisible = () => {
    // A quick return after a web edit must pull the new reminder schedule.
    // The small window only coalesces the native and document resume events.
    if (!document.hidden && Date.now() - foregroundSync >= 3_000) {
      foregroundSync = Date.now()
      queueSync()
    }
  }
  const unregister = watch(activeArchiveId, () => { currentSyncConflict.value = null; stop(); foregroundSync = 0; onVisible() }, { immediate: true })
  const unregisterResume = watch(nativeActive, active => { if (active) onVisible() })
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    unregister()
    unregisterResume()
    stop()
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

export async function listConflicts() {
  return (await openArchiveDb()).select<StoredRow>('SELECT * FROM conflict_backup WHERE profile_id=? AND deleted_at IS NULL ORDER BY created_at DESC', [activeArchiveId.value])
}

export async function restoreConflict(id: string) {
  const profile = activeArchiveId.value
  await runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    const [item] = await db.select<StoredRow>('SELECT * FROM conflict_backup WHERE uuid=? AND profile_id=? AND deleted_at IS NULL', [id,profile])
    if (!item || item.source === 'decision' || !isModule(item.entity) || !order.includes(item.entity)) throw new Error('冲突备份已不存在。')
    const previous = parseRow(item).version as StoredRow
    await db.transaction(async tx => {
      const state = await writeState(tx, profile)
      const [current] = await tx.select<StoredRow>(`SELECT * FROM ${item.entity} WHERE uuid=? AND profile_id=?`, [previous.uuid,profile])
      if (current) await conflict(tx, profile, item.entity, previous.uuid, 'before-restore', current)
      await writeStored(tx, item.entity, { ...previous, updated_at: stamp(current?.updated_at), deleted_at: null, sync_state: state,
        base_version: current?.base_version ?? null })
      await tx.execute('UPDATE conflict_backup SET deleted_at=? WHERE profile_id=? AND uuid=?', [stamp(),profile,id])
    })
    await reloadLocalArchive()
    archiveChanged()
  })
  queueSync()
}

async function readPendingDecision(id?: string) {
  const profile = activeArchiveId.value
  if (!(await binding(profile))?.enabled) return null
  const db = await openArchiveDb()
  const [item] = await db.select<StoredRow>(
    `SELECT ${tableColumns('conflict_backup').join(',')} FROM conflict_backup
      WHERE profile_id=? AND source='decision' AND deleted_at IS NULL AND (? IS NULL OR uuid=?)
      ORDER BY created_at,uuid LIMIT 1`, [profile,id??null,id??null])
  if (!item || !isModule(item.entity) || !order.includes(item.entity)) return null
  const [local] = await db.select<StoredRow>(
    `SELECT ${tableColumns(item.entity).join(',')} FROM ${item.entity} WHERE profile_id=? AND uuid=?`,[profile,item.record_uuid])
  if (!local || profile !== activeArchiveId.value) return null
  const remote = parseRow(item).remote as Remote
  return { id:item.uuid, profile, entity:item.entity, localVersion:local.updated_at, remoteVersion:remote.version_at,
    local:parseRow(local), remote:remote.payload, remoteDeleted:Boolean(remote.deleted_at) }
}

export async function openSyncDecision(id?: string) {
  const next = await readPendingDecision(id)
  if (id || next?.id !== deferredConflict) currentSyncConflict.value = next
}
export function deferSyncDecision() {
  deferredConflict = currentSyncConflict.value?.id ?? ''
  currentSyncConflict.value = null
}

const mergeFields = new Set(['title','notes','content','description','note','nickname','bio','motto','location','theme','duration_mode','feeling','fulfilled_note'])
export const conflictMergeFields = (decision) => [...mergeFields].filter(key =>
  [decision.local[key],decision.remote[key]].some(value => typeof value === 'string') &&
  String(decision.local[key] ?? '') !== String(decision.remote[key] ?? ''))

function versionedRemote(table: ModuleName, profile: string, current: StoredRow, remote: Remote) {
  const entity = incomingData(table,remote.payload,current)
  const row = toStored(table,profile,current.uuid,{...entity,updated_at:remote.version_at},'synced',current,true)
  return { ...row, updated_at:remote.version_at, base_version:remote.version_at, deleted_at:remote.deleted_at }
}

export async function resolveSyncDecision(selection: 'latest'|'duplicate'|'merge', fields: Entity = {}) {
  const decision = currentSyncConflict.value
  if (!decision) return
  await runLocalWrite(async () => {
    const { profile, entity: table } = decision
    assertArchive(profile)
    const db = await openArchiveDb()
    const [item] = await db.select<StoredRow>(
      "SELECT " + tableColumns('conflict_backup').join(',') +
      " FROM conflict_backup WHERE uuid=? AND profile_id=? AND source='decision' AND deleted_at IS NULL",[decision.id,profile])
    if (!item || !(await binding(profile))?.enabled) throw new Error('此冲突已关闭或云同步已停用。')
    const [current] = await db.select<StoredRow>(`SELECT ${tableColumns(table).join(',')} FROM ${table} WHERE uuid=? AND profile_id=?`,[item.record_uuid,profile])
    const remote = parseRow(item).remote as Remote
    if (!current || (selection === 'merge' && (current.updated_at !== decision.localVersion || remote.version_at !== decision.remoteVersion))) {
      throw new Error('两份版本有变化，请关闭后重新打开。')
    }
    let copy
    const written: string[] = []
    const files = await archiveFiles()
    try {
      if (selection === 'duplicate') copy = await prepareConflictCopy(db,files,table,profile,current,written)
      await db.transaction(async tx => {
        const [latest] = await tx.select<StoredRow>(`SELECT ${tableColumns(table).join(',')} FROM ${table} WHERE uuid=? AND profile_id=?`,[current.uuid,profile])
        if (latest?.updated_at !== current.updated_at) throw new Error('本机版本已变化，请重新打开冲突。')
        if (copy) {
          for (const { table, row } of copy.records) await writeStored(tx,table,row)
          for (const photo of copy.photos) {
            await tx.execute(`INSERT INTO photo_files(profile_id,kind,ref_id,uuid,original,thumbnail,thumb_dirty)
              VALUES(?,?,?,?,?,?,?)`,photo)
          }
        }
        const cloud = versionedRemote(table,profile,current,remote)
        if (selection === 'merge') {
          if (remote.deleted_at || current.deleted_at) throw new Error('已删除的记录可拉取远端或另存本机版本。')
          const merged = { ...parseRow(current), ...Object.fromEntries(Object.entries(fields).filter(([key,value]) =>
            mergeFields.has(key) && typeof value === 'string')) }
          if ('title' in merged && table !== 'diary_entry' && !String(merged.title ?? '').trim()) throw new Error('标题不能为空。')
          if (table === 'diary_entry') merged.word_count = (await import('../../lib/diary.js')).diaryWordCount(merged.content ?? '')
          const baseline = compare(remote.version_at,current.updated_at) > 0 ? remote.version_at : current.updated_at
          const row = toStored(table,profile,current.uuid,merged,'dirty',{...current,updated_at:baseline,base_version:remote.version_at})
          await writeStored(tx,table,row)
        } else await writeStored(tx,table,cloud)
        await tx.execute('UPDATE conflict_backup SET deleted_at=? WHERE uuid=? AND profile_id=?',[stamp(),item.uuid,profile])
      })
    } catch (error) {
      await Promise.allSettled(written.map(path => files.remove(path)))
      throw error
    }
    await reloadLocalArchive(profile)
    archiveChanged()
  })
  currentSyncConflict.value = null
  queueSync()
}
 
async function prepareConflictCopy(db,files,table: ModuleName,profile:string,current:StoredRow,written:string[]) {
  // Rows with a per-day or per-parent uniqueness rule are kept in an independent local archive.
  const separate = ['profiles','diary_entry','habit_checkins'].includes(table) ||
    (table==='wishlist_logs' && current.kind==='fulfilled')
  const owner = separate ? crypto.randomUUID() : profile
  const records: { table:ModuleName, row:StoredRow }[] = []
  const photos = []
  if (separate) {
    const settings = table==='profiles' ? parseRow(current) : {theme:'light',duration_mode:'smart'}
    records.push({table:'profiles',row:toStored('profiles',owner,owner,{
      ...settings,label:table==='profiles'?'资料冲突副本':'记录冲突副本',is_active:0,
    },'local')})
  }
  if (table==='profiles') return {records,photos}
  const entity = parseRow(current)
  if (separate && ['habit_checkins','wishlist_logs'].includes(table)) {
    const parentTable: ModuleName = table==='habit_checkins' ? 'habit' : 'wishlist'
    const [parent] = await db.select<StoredRow>(
      `SELECT ${tableColumns(parentTable).join(',')} FROM ${parentTable} WHERE profile_id=? AND uuid=?`,[profile,current.parent_uuid])
    if (!parent) throw new Error('缺少关联记录，无法安全另存。')
    const parentId = crypto.randomUUID()
    const parentCopy = await duplicateMedia(db,files,parentTable,parseRow(parent),profile,owner,parentId,photos,written)
    records.push({table:parentTable,row:toStored(parentTable,owner,parentId,parentCopy,'local')})
    if (table==='habit_checkins') entity.parent_id=parentId
    else entity.wish_id=parentId
  }
  if (table==='tasks') entity.linked_study_id=null
  const id=crypto.randomUUID()
  const copy=await duplicateMedia(db,files,table,entity,profile,owner,id,photos,written)
  records.push({table,row:toStored(table,owner,id,copy,separate?'local':'dirty')})
  return {records,photos}
}

async function duplicateMedia(db,files,table:ModuleName,entity:Entity,profile:string,owner:string,id:string,photos,written:string[]) {
  const kind=Object.keys(photoTables).find(key=>photoTables[key]===table)
  if (!kind) return entity
  async function clone(path: string) {
    const [,ref,filename] = path.split('/')
    const [photo]=await db.select<PhotoFile>(`SELECT profile_id,kind,ref_id,uuid,original,thumbnail,thumb_dirty,deleted_at
      FROM photo_files WHERE profile_id=? AND kind=? AND ref_id=? AND uuid=?`,[profile,kind,ref,filename?.slice(0,-5)])
    if (!photo) throw new Error('有照片尚未下载，请稍后再另存。')
    const uuid=crypto.randomUUID()
    const prefix=`photos/${new Date().getFullYear()}/${uuid}`
    const original=photo.original ? prefix+'_origin.webp' : null
    const thumbnail=prefix+'_thumb.webp'
    for (const [source,target] of [[photo.original,original],[photo.thumbnail,thumbnail]]) {
      if (!source || !target) continue
      const blob=await files.read(photo.deleted_at?'trash/'+source:source)
      if (!blob) throw new Error('有照片暂时无法读取，请重试。')
      await files.write(target,blob)
      written.push(target)
    }
    photos.push([owner,kind,id,uuid,original,thumbnail,Number(owner===profile)])
    return `demo/${id}/${uuid}.webp`
  }
  if (entity.cover_path) entity.cover_path=await clone(entity.cover_path)
  for (const key of ['images','image_urls']) {
    if (!Array.isArray(entity[key])) continue
    const cloned=[]
    for (const photo of entity[key]) cloned.push(photo?.path ? {...photo,path:await clone(photo.path)} : photo)
    entity[key]=cloned
  }
  return entity
}
