import { readonly, ref, shallowRef, watch } from 'vue'
import { appStore } from '../../stores/appStore.js'
import { archiveCloudSession, cloudBound, cloudUser, suspendArchiveCloud } from '../../lib/supabase.js'
import { imageKitPhotoId, imageKitMetadata, newImageKitPhotoId } from '../../lib/imageKitIdentity.js'
import { flushImageKitQueue, imageKitQueueStatus, stopOptionalImageKitUploads, uploadImageKitAvatar } from '../../lib/imageKitPhotos.js'
import { nativeActive } from '../../utils/nativeLifecycle.js'
import { oldAvatarBlob, readLocalAvatar } from '../../lib/avatarImage.js'
import { cloudErrorCategory, cloudSyncMessage, requestWithTimeout, retryCloudRead } from '../../utils/requestWithTimeout.js'
import { openArchiveDb } from './db'
import { activeArchiveId, archiveChanged, assertArchive, migrateLegacyProfileAvatar, reloadLocalArchive, reloadLocalProfile, runLocalWrite, writeState, writeStored } from './index'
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
type ProfileIdentity = { account: string, avatar: string | null, fileId?: string | null, registeredAt: string, updatedAt: string }
const profileBinding = shallowRef<{ profile: string, account: string, identity: ProfileIdentity | null } | null>(null)
export const archiveProfileBinding = readonly(profileBinding)
const identityKey = (profile: string) => 'sync_profile_identity:' + profile
const profileFields = ['nickname','bio','motto','birthday','birthday_calendar','location','theme','duration_mode']
let profileWork = Promise.resolve()
let task: Promise<void> | null = null
let requested = false
let runToken = 0
let foregroundSync = 0
let retryTimer
const retryDelays = [1000, 3000, 8000]
let deferredConflict = ''

const check = result => {
  if (result.error) throw Object.assign(new Error(result.error.message),{code:result.error.code,status:result.status})
  return result.data
}
const rowRejected = error => /^(?:22|23)[0-9A-Z]{3}$/.test(error?.code ?? '') || error?.code === 'P0001'
const cloudRequest = request => requestWithTimeout(signal => request.abortSignal?.(signal) ?? request)

async function* pushChanges(client, account: string, table: ModuleName, rows: StoredRow[], profile: string, token: number, remoteProfile?: Remote, deferAvatar = false) {
  const encoder = new TextEncoder()
  let start = 0
  let batchEnabled = true
  while (start < rows.length) {
    assertRun(profile,token)
    const changes = []
    let bytes = 0
    for (const record of rows.slice(start)) {
      const payload = stripLocalMedia(table,record)
      let base = record.base_version
      if (table === 'profiles') {
        const fields = parseRow(record)
        if (remoteProfile && Array.isArray(fields.profile_sync_fields) && fields.profile_sync_fields.length) {
          base = remoteProfile.version_at
          for (const key of profileFields) {
            if (fields.profile_sync_fields.includes(key)) continue
            if (Object.hasOwn(remoteProfile.payload,key)) payload[key] = remoteProfile.payload[key]
            else delete payload[key]
          }
        }
        if (!deferAvatar && fields.avatar_sync_owner === account) {
          const localAvatar = fields.avatar_local_path
          const blob = await readLocalAvatar(localAvatar,profile) ?? oldAvatarBlob(fields.avatar_url)
          if (localAvatar && !blob) throw new Error('头像文件在本机不可用，请重新选择头像。')
          const assetId = localAvatar?.split('/').at(-1)?.slice(0,-5) ?? newImageKitPhotoId()
          const asset = blob ? await uploadImageKitAvatar(client,account,assetId,blob).catch(cause => {
            if (cloudErrorCategory(cause) === 'AUTH') throw cause
            throw Object.assign(new Error('头像上传失败，已保存本地，稍后自动补传',{ cause }),{code:'AVATAR_PENDING'})
          }) : null
          payload.avatar_url = asset?.url ?? null
          payload.avatar_file_id = asset?.fileId ?? null
          assertRun(profile,token)
        }
      }
      const change = { p_entity:table, p_uuid:record.uuid, p_version_at:record.updated_at, p_deleted_at:record.deleted_at,
        p_payload:payload, p_base_at:base }
      const size = encoder.encode(JSON.stringify(change)).length
      if (changes.length && bytes + size > 900_000) break
      changes.push(change)
      bytes += size
    }
    if (batchEnabled && changes.length > 1 && bytes < 900_000) {
      const batch = await cloudRequest(client.rpc('push_archive_batch_v1',{ p_changes:changes }))
      if (batch.error?.code === 'PGRST202' || batch.error?.code === '42883') batchEnabled = false
      else {
        const results = check(batch)
        if (!Array.isArray(results) || results.length !== changes.length) throw new Error('云端返回的同步批次不完整。')
        for (const [index,response] of results.entries()) yield { record: rows[start + index],response }
        start += changes.length
        continue
      }
    }
    for (const [index,change] of changes.entries()) {
      assertRun(profile,token)
      yield { record:rows[start + index],response:await cloudRequest(client.rpc('push_archive_change_checked',change)) }
    }
    start += changes.length
  }
}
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

function cachedProfileIdentity(value: string | undefined, account: string): ProfileIdentity | null {
  try {
    const identity = JSON.parse(value ?? 'null')
    return identity?.account === account && Number.isFinite(Date.parse(identity.updatedAt)) ? identity : null
  } catch { return null }
}

async function loadProfileBinding(profile: string, token: number) {
  const current = await binding(profile)
  assertRun(profile,token)
  if (!current?.enabled) { profileBinding.value = null; return }
  const [saved] = await (await openArchiveDb()).select<{ value: string }>('SELECT value FROM archive_meta WHERE key=?',[identityKey(profile)])
  assertRun(profile,token)
  const latest = profileBinding.value
  let identity = cachedProfileIdentity(saved?.value,current.account_id)
  if (latest?.profile === profile && latest.account === current.account_id && latest.identity
    && (!identity || compare(latest.identity.updatedAt,identity.updatedAt) > 0)) identity = latest.identity
  profileBinding.value = { profile,account:current.account_id,identity }
  return current
}

async function saveProfileIdentity(remote: Remote, account: string, profile: string, token: number) {
  const row = remote.payload
  const identity: ProfileIdentity = { account,avatar:row.avatar_url ?? null,fileId:row.avatar_file_id ?? null,
    registeredAt:row.registered_at ?? row.created_at,updatedAt:remote.version_at }
  return runLocalWrite(async () => {
    assertRun(profile,token)
    const db = await openArchiveDb()
    const key = identityKey(profile)
    const [saved] = await db.select<{ value: string }>('SELECT value FROM archive_meta WHERE key=?',[key])
    const previous = cachedProfileIdentity(saved?.value,account)
    assertRun(profile,token)
    if (previous && compare(previous.updatedAt,identity.updatedAt) > 0) return previous
    if (saved?.value !== JSON.stringify(identity)) await db.execute(
      'INSERT INTO archive_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, JSON.stringify(identity)])
    assertRun(profile,token)
    profileBinding.value = { profile,account,identity }
    return identity
  })
}

async function readRemoteProfile(client, account: string): Promise<Remote | null> {
  return check(await cloudRequest(client.from('archive_sync_records').select('entity,uuid,version_at,changed_at,deleted_at,payload')
    .eq('entity','profiles').eq('uuid',account).maybeSingle()))
}

function syncProfile(client, account: string, profile: string, token: number) {
  const run = profileWork.then(async () => {
    assertRun(profile,token)
    await migrateLegacyProfileAvatar(profile)
    const db = await openArchiveDb()
    let remote = await readRemoteProfile(client,account)
    assertRun(profile,token)
    const [local] = await db.select<StoredRow>('SELECT * FROM profiles WHERE uuid=?',[profile])
    let changed = false
    let pendingAvatarError
    if (local?.sync_state === 'dirty' && (!remote || compare(local.updated_at,remote.version_at) > 0)) {
      const send = async (deferAvatar = false) => {
        for await (const { record,response } of pushChanges(client,account,'profiles',[local],profile,token,remote ?? undefined,deferAvatar)) {
          const result = check(response) as { conflict: boolean, record: Remote }
          await runLocalWrite(() => applyRemote(result.record,profile,token,record,result.conflict,deferAvatar))
          remote = result.record
          changed = true
        }
      }
      try { await send() }
      catch (error) {
        if (error?.code !== 'AVATAR_PENDING') throw error
        pendingAvatarError = error
        const { profile_sync_fields:fields } = parseRow(local)
        if (fields?.some(field=>profileFields.includes(field))) await send(true)
      }
    } else if (remote && (local?.sync_state === 'dirty' || !local?.base_version || compare(remote.version_at,local.base_version) > 0)) {
      await runLocalWrite(() => applyRemote(remote,profile,token))
      changed = true
    }
    const refreshLocal = () => runLocalWrite(async () => {
      assertRun(profile,token)
      await reloadLocalProfile(profile)
      archiveChanged('profiles')
    })
    if (remote) await saveProfileIdentity(remote,account,profile,token)
    if (changed) await refreshLocal()
    if (pendingAvatarError) throw pendingAvatarError
  })
  profileWork = run.catch(() => {})
  return run
}

export async function refreshArchiveProfile() {
  const profile = activeArchiveId.value
  if (!profile || appStore.direct || !cloudBound.value) return
  const token = runToken
  const current = await loadProfileBinding(profile,token)
  if (!current || navigator.onLine === false) return
  const { client,user } = await archiveCloudSession()
  assertRun(profile,token)
  if (user.id !== current.account_id) return
  await syncProfile(client,user.id,profile,token)
}

export async function syncStatus() {
  const profile = activeArchiveId.value
  const current = await binding(profile)
  const db = await openArchiveDb()
  const queue = await db.select<{ count: number }>(cloudModules.map(table =>
    `SELECT count(*) AS count FROM ${table} WHERE profile_id=? AND sync_state='dirty'`).join(' UNION ALL '), cloudModules.map(() => profile))
  const [photos] = await db.select<{ count: number }>('SELECT count(*) AS count FROM photo_files WHERE profile_id=? AND thumb_dirty=1 AND deleted_at IS NULL', [profile])
  const stored = current?.last_error ?? ''
  const [category, ...parts] = stored.split('|')
  const error = parts.length ? parts.join('|') : stored ? cloudSyncMessage(new Error(stored)) : ''
  return { enabled: current?.enabled === 1 && cloudBound.value, lastSync: current?.last_sync_at ?? null, error,
    state:running.value ? 'syncing' : category === 'PARTIAL' ? 'partial' : stored ? 'error' : 'idle',
    retryable:['PARTIAL','NETWORK','SERVER'].includes(category), needsLogin:category==='AUTH',
    pending: queue.reduce((sum, row) => sum + row.count, 0) + (current?.enabled ? photos.count : 0) }
}

export async function planSync() {
  const { client, user } = await archiveCloudSession()
  const profile = activeArchiveId.value
  const existing = await binding(profile)
  if (existing && existing.account_id !== user.id) throw new Error('这个档案已绑定其他云账号。请切换档案后再试。')
  // Re-enabling a known binding does not need the initial merge probe.
  if (existing) {
    assertArchive(profile)
    return { profile, account:user.id, cloud:false, local:false, existing:true }
  }
  if (navigator.onLine === false) throw Object.assign(new Error('当前离线'),{code:'NETWORK'})
  const anyCloud = await retryCloudRead(async signal => {
    const result = await client.from('archive_sync_records').select('uuid').neq('entity','profiles')
      .is('deleted_at',null).limit(1).abortSignal(signal)
    return check(result).length
  },()=>profile===activeArchiveId.value && user.id===cloudUser.value?.id)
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
  const { client,user } = await archiveCloudSession()
  if (user.id !== plan.account) throw new Error('云账号已变化，请重新确认。')
  const cloudProfile = !plan.existing && await readRemoteProfile(client,user.id)
  await runLocalWrite(async () => {
    assertArchive(plan.profile)
    const db = await openArchiveDb()
    await db.transaction(async tx => {
      await tx.execute(`INSERT INTO sync_binding(profile_id,account_id,enabled) VALUES(?,?,1)
        ON CONFLICT(profile_id) DO UPDATE SET enabled=1,last_error=NULL
        WHERE account_id=excluded.account_id`, [plan.profile, plan.account])
      for (const table of cloudModules) {
        if (table === 'profiles') {
          await tx.execute(`UPDATE profiles SET sync_state='dirty',
            data=CASE WHEN EXISTS(SELECT 1 FROM json_each(profiles.data,'$.profile_sync_fields') WHERE value='avatar_url')
              THEN json_set(data,'$.avatar_sync_owner',?) ELSE data END
            WHERE profile_id=? AND (sync_state='dirty' OR (sync_state='local' AND
              (?=0 OR json_array_length(data,'$.profile_sync_fields')>0)))`, [plan.account,plan.profile,Number(Boolean(cloudProfile))])
          continue
        }
        await tx.execute(`UPDATE ${table} SET sync_state='dirty' WHERE profile_id=? AND sync_state='local'`, [plan.profile])
      }
    })
    await reloadLocalArchive()
  })
  await loadProfileBinding(plan.profile,runToken)
  window.dispatchEvent(new Event('xingxuji:notification-binding'))
  try { await syncNow({manual:true}); return { synced: true } }
  catch { queueSync(); return { synced: false } }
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
  stop(true)
  await runLocalWrite(async () => {
    const db = await openArchiveDb()
    await db.execute('UPDATE sync_binding SET enabled=0,last_error=NULL WHERE profile_id=?', [profile])
  })
  currentSyncConflict.value = null
  profileBinding.value = null
  stopOptionalImageKitUploads()
  window.dispatchEvent(new Event('xingxuji:notification-binding'))
  return { wechatPaused }
}

function stop(keepSession = false) {
  runToken++
  requested = false
  clearTimeout(retryTimer)
  if (!keepSession) suspendArchiveCloud()
}
export const pauseSync = () => stop()

const assertRun = (profile: string, token: number) => {
  assertArchive(profile)
  if (token !== runToken) throw new DOMException('云同步已暂停。', 'AbortError')
}

function references(table: ModuleName, row: Entity) {
  if (table === 'wishlist') return [{ path: row.cover_path }]
  return row.images ?? row.image_urls ?? row.payload?.images ?? []
}

const pendingImageKitPhoto = photo => Boolean(imageKitPhotoId(photo?.path) && !imageKitMetadata(photo).fileId)

function stripLocalMedia(table: ModuleName, row: StoredRow) {
  const data = parseRow(row)
  delete data.local_details
  delete data.category_id
  if (table === 'profiles') {
    delete data.avatar_url
    delete data.avatar_file_id
    delete data.avatar_local_path
    delete data.avatar_cloud_owner
    delete data.registered_at
    delete data.avatar_sync_owner
    delete data.avatar_cached_url
    delete data.avatar_cloud_copy
    delete data.profile_sync_fields
    delete data.created_at
    delete data.role
    delete data.label
    delete data.is_active
  }
  const slim = photos => Array.isArray(photos) ? photos.filter(photo => !pendingImageKitPhoto(photo)).map(photo => typeof photo?.path === 'string'
    ? { path: photo.path, url: '', caption: photo.caption ?? '', ...imageKitMetadata(photo) }
    : { url: photo?.url ?? '', path: null, caption: photo?.caption ?? '' }) : []
  if (data.images) data.images = slim(data.images)
  if (data.image_urls) data.image_urls = slim(data.image_urls)
  if (data.payload?.images) data.payload = { ...data.payload,images:slim(data.payload.images) }
  if (data.cover_path && pendingImageKitPhoto({ path:data.cover_path,url:data.cover_url,fileId:data.cover_file_id })) {
    data.cover_path = data.cover_url = data.cover_file_id = null
  }
  if (data.cover_path && !imageKitPhotoId(data.cover_path)) data.cover_url = ''
  return data
}

function incomingData(table: ModuleName, payload: Entity, local?: StoredRow) {
  const result = { ...payload }
  if (table === 'profiles') {
    const previous = local ? parseRow(local) : {}
    delete result.role
    delete result.avatar_sync_owner
    delete result.avatar_cached_url
    delete result.avatar_cloud_copy
    delete result.avatar_local_path
    delete result.profile_sync_fields
    if (local) result.created_at = local.created_at
    const stagedName = previous.avatar_local_path?.split('/').at(-1)
    const retainPath = stagedName && result.avatar_url?.endsWith('/'+stagedName)
      || Boolean(previous.avatar_url && previous.avatar_url === result.avatar_url)
    return { ...result, label: previous.label ?? '我的档案', is_active: 1,
      avatar_local_path: retainPath ? previous.avatar_local_path ?? null : null, avatar_cloud_owner:result.id }
  }
  const photos = list => Array.isArray(list) ? list.map(photo => {
    if (!photo?.path) return photo
    const [, id, name] = photo.path.split('/')
    return { path: `demo/${id}/${name}`, url: '', caption: photo.caption ?? '', ...imageKitMetadata(photo) }
  }) : []
  if (result.images) result.images = photos(result.images)
  if (result.image_urls) result.image_urls = photos(result.image_urls)
  if (result.payload?.images) result.payload = { ...result.payload,images:photos(result.payload.images) }
  if (result.cover_path) {
    const [, id, filename] = result.cover_path.split('/')
    result.cover_path = `demo/${id}/${filename}`
    if (!imageKitPhotoId(result.cover_path)) result.cover_url = null
  }
  delete result.category_id
  if (local && !local.deleted_at) {
    const previous = parseRow(local)
    if (Object.hasOwn(previous,'category_id')) result.category_id = previous.category_id
    if (previous.local_details) result.local_details = previous.local_details
    const preserve = (incoming, saved) => {
      const pending = Array.isArray(saved) ? saved.filter(pendingImageKitPhoto) : []
      return pending.length ? [...(incoming ?? []), ...pending.filter(image => !(incoming ?? []).some(photo => photo.path === image.path))] : incoming
    }
    if (previous.images) result.images = preserve(result.images,previous.images)
    if (previous.image_urls) result.image_urls = preserve(result.image_urls,previous.image_urls)
    if (previous.payload?.images) result.payload = { ...result.payload,images:preserve(result.payload?.images,previous.payload.images) }
    if (!result.cover_path && pendingImageKitPhoto({ path:previous.cover_path,url:previous.cover_url,fileId:previous.cover_file_id })) {
      result.cover_path = previous.cover_path
    }
    if (previous.payload?.artwork_file && !result.payload?.artwork_file &&
        result.images?.some(photo => pendingImageKitPhoto(photo) && photo.path.endsWith('/'+previous.payload.artwork_file))) {
      result.payload = { ...result.payload, artwork_file:previous.payload.artwork_file }
    }
  }
  return result
}

function applyMediaProjection(local: StoredRow, incoming: Entity) {
  const data = parseRow(local)
  const retainLocalAttachment = (previous, remote) => {
    if (!Array.isArray(previous)) return remote
    const incomingPaths = new Set((remote ?? []).map(photo=>photo.path))
    if (!previous.some(photo=>imageKitMetadata(photo).fileId && !incomingPaths.has(photo.path))) return remote
    const preferred = new Map(previous.filter(photo=>imageKitMetadata(photo).fileId).map(photo=>{
      const id = imageKitPhotoId(photo.path)
      return [photo.path.replace(id,id.slice(0,14)+'4'+id.slice(15)), photo]
    }))
    const images = (remote ?? []).map(photo=>preferred.get(photo.path) ?? photo)
    const paths = new Set(images.map(photo=>photo.path))
    return [...images,...previous.filter(photo=>imageKitMetadata(photo).fileId && !paths.has(photo.path))]
  }
  for (const field of ['images','image_urls']) {
    if (Object.hasOwn(incoming,field)) data[field] = retainLocalAttachment(data[field],incoming[field])
  }
  if (!imageKitMetadata({ path:data.cover_path,url:data.cover_url,fileId:data.cover_file_id }).fileId || incoming.cover_file_id) {
    for (const field of ['cover_path','cover_url','cover_file_id']) {
      if (Object.hasOwn(incoming,field)) data[field] = incoming[field]
    }
  }
  if (Object.hasOwn(incoming,'poster_url')) data.poster_url = incoming.poster_url
  if (Object.hasOwn(incoming.payload ?? {},'images')) {
    data.payload = { ...data.payload,images:retainLocalAttachment(data.payload?.images,incoming.payload.images) }
  }
  if (Object.hasOwn(incoming.payload ?? {},'artwork_file')) {
    const current = data.payload?.artwork_file
    const keepLocal = current && data.images?.some(photo=>photo.path?.endsWith('/'+current) && imageKitMetadata(photo).fileId)
    data.payload = { ...data.payload,artwork_file:keepLocal ? current : incoming.payload.artwork_file }
  }
  return JSON.stringify(data)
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

async function applyRemote(remote: Remote, profile: string, token: number, sent?: StoredRow, rejected = false, deferAvatar = false) {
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
      if (table !== 'profiles' && (rejected || (!sent && local.sync_state === 'dirty' && compare(remote.version_at,local.updated_at) !== 0
          && (!local.base_version || compare(remote.version_at,local.base_version) > 0)))) {
        await rememberPending(tx,profile,table,local,remote)
        return
      }
      const freshness = compare(remote.version_at, local.updated_at)
      const sameDeletion = Boolean(remote.deleted_at) === Boolean(local.deleted_at)
      if ((!sent && freshness < 0 && (table !== 'profiles' || local.base_version)) || (freshness === 0 && !remote.deleted_at && local.deleted_at)) return
      if (table !== 'profiles' && freshness === 0 && sameDeletion && (sent?.updated_at === local.updated_at || local.sync_state === 'synced')) {
        if (sent && remote.superseded) {
          const older = remote.superseded
          const lost = toStored(table, profile, uuid, { ...incomingData(table, older.payload, local), updated_at: older.version_at }, 'synced', null, true)
          await conflict(tx, profile, table, uuid, 'cloud', { ...lost, deleted_at: older.deleted_at })
        }
        if (!sent && !remote.deleted_at) {
          const data = applyMediaProjection(local,incomingData(table,remote.payload,local))
          await tx.execute(`UPDATE ${table} SET data=?,sync_state='synced',base_version=? WHERE uuid=? AND profile_id=?`,[data,remote.version_at,uuid,profile])
        } else await tx.execute(`UPDATE ${table} SET sync_state='synced',base_version=? WHERE uuid=? AND profile_id=?`, [remote.version_at, uuid, profile])
        return
      }
      if (table !== 'profiles' && (local.sync_state === 'dirty' || local.sync_state === 'local')) {
        if (freshness > 0 || !sameDeletion || JSON.stringify(stripLocalMedia(table, local)) !== JSON.stringify(remote.payload)) {
          await conflict(tx, profile, table, uuid, 'local', local)
        }
      }
    }
    const entity = incomingData(table, remote.payload, local)
    if (table === 'profiles') entity.avatar_cloud_owner = remote.uuid
    const keepPending = deferAvatar && table === 'profiles' && local && !rejected && local.updated_at === sent?.updated_at
    if (keepPending) Object.assign(entity,{ avatar_url:null,avatar_file_id:null,avatar_local_path:parseRow(local).avatar_local_path,
      avatar_sync_owner:remote.uuid,profile_sync_fields:['avatar_url'] })
    const version = keepPending ? stamp(remote.version_at) : remote.version_at
    const row = toStored(table, profile, uuid, { ...entity, updated_at:version }, keepPending ? 'dirty' : 'synced', local, true)
    row.updated_at = version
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
    if (imageKitPhotoId(`demo/${file.ref_id}/${file.uuid}.webp`)) continue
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
      if (imageKitPhotoId(path)) continue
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

export function syncNow({ manual = false } = {}): Promise<void> {
  if (task) {
    if (!manual) { requested = true; return task }
    const owner = activeArchiveId.value, epoch = runToken
    return task.catch(()=>{}).then(()=>{
      assertRun(owner,epoch)
      return syncNow({manual:true})
    })
  }
  const profile = activeArchiveId.value
  const token = runToken
  const syncBatchAt = stamp()
  task = (async () => {
    const current = await binding(profile)
    if (!current?.enabled || !cloudBound.value) return
    assertRun(profile, token)
    running.value = true
    const db = await openArchiveDb()
    try {
      if (navigator.onLine === false) throw new Error('当前离线，联网后会重试。')
      const { client, user } = await archiveCloudSession()
      if (user.id !== current.account_id) throw new Error('登录账号与当前档案绑定不一致。')
      if (!manual) void flushImageKitQueue({client,owner:user.id,scope:profile}).catch(()=>{})
      let profileError
      try { await syncProfile(client,user.id,profile,token) }
      catch (error) { assertRun(profile,token); profileError = error }
      const uploadsFailed = await pushThumbnails(client, user.id, profile, token)
      let deferred = 0
      for (const table of order) {
        if (table === 'profiles') continue
        let after: StoredRow | undefined
        for (;;) {
          const rows = await db.select<StoredRow>(`SELECT * FROM ${table} WHERE profile_id=? AND sync_state='dirty' AND updated_at<=?
          AND NOT EXISTS (SELECT 1 FROM conflict_backup c WHERE c.profile_id=${table}.profile_id
            AND c.entity=? AND c.record_uuid=${table}.uuid AND c.source='decision' AND c.deleted_at IS NULL)
          ${after ? 'AND (updated_at,uuid) > (?,?)' : ''} ORDER BY updated_at,uuid LIMIT 25`,
          after ? [profile,syncBatchAt,table,after.updated_at,after.uuid] : [profile,syncBatchAt,table])
          if (!rows.length) break
          after = rows.at(-1)
          for await (const { record,response } of pushChanges(client,user.id,table,rows,profile,token)) {
            assertRun(profile,token)
            if (rowRejected(response.error)) { deferred++; continue }
            const result = check(response) as { conflict: boolean, record: Remote }
            await runLocalWrite(() => applyRemote(result.record, profile, token, record, result.conflict))
          }
          if (rows.length < 25) break
        }
      }
      let time = current.cursor_time
      let [entity, id] = (current.cursor_id ?? ':').split(':')
      for (;;) {
        assertRun(profile, token)
        const page = check(await cloudRequest(client.rpc('pull_archive_changes_v2', {
          p_after_at: time, p_after_entity: entity || null, p_after_uuid: id || null, p_limit: 25,
        }))) as Remote[]
        if (!page.length) break
        await runLocalWrite(async () => {
          for (const row of page) if (row.entity !== 'profiles') await applyRemote(row, profile, token)
          const last = page.at(-1)!
          time = last.changed_at
          entity = last.entity
          id = last.uuid
          await db.execute('UPDATE sync_binding SET cursor_time=?,cursor_id=? WHERE profile_id=?', [time, entity + ':' + id, profile])
        })
        if (page.length < 25) break
      }
      assertRun(profile, token)
      await reconcilePhotoTrash(profile)
      const downloadsFailed = await pullThumbnails(client, user.id, profile, token)
      assertRun(profile, token)
      // Publish the record before retrying photo attachments. Don't report success for queued photos.
      let pendingPhotos = false
      if (manual) {
        await flushImageKitQueue({client,owner:user.id,scope:profile,reset:true})
        assertRun(profile,token)
        pendingPhotos = (await imageKitQueueStatus()) > 0
        assertRun(profile,token)
      }
      if (pendingPhotos || uploadsFailed || downloadsFailed || profileError?.code === 'AVATAR_PENDING') {
        throw Object.assign(new Error('部分内容待补传'),{ code:'PARTIAL' })
      }
      if (deferred) throw new Error(`有 ${deferred} 条记录未通过云端校验，已保留在本机，可在编辑后重试同步。`)
      if (profileError) throw profileError
      await db.execute('UPDATE sync_binding SET last_sync_at=?,last_error=NULL WHERE profile_id=?', [syncBatchAt, profile])
    } catch (error) {
      if (token !== runToken || activeArchiveId.value !== profile) return
      const category = error?.code === 'PARTIAL' ? 'PARTIAL' : cloudErrorCategory(error)
      const message = category === 'PARTIAL' ? '部分内容待补传' : cloudSyncMessage(error)
      await db.execute('UPDATE sync_binding SET last_error=? WHERE profile_id=?', [category+'|'+message, profile])
      throw Object.assign(new Error(message,{cause:error}),{code:category})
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
  const token = runToken
  const attempt = (number: number) => {
    void syncNow().catch(error => {
      if (error?.code==='AUTH' || error?.code==='BIZ') return
      if (token === runToken && navigator.onLine !== false && number < retryDelays.length && !retryTimer) {
        schedule(retryDelays[number], number + 1)
      }
    })
  }
  const schedule = (delay: number, number: number) => {
    retryTimer = setTimeout(() => { retryTimer = undefined; attempt(number) }, delay)
  }
  schedule(300, 0)
}

export function startSync() {
  if (!appStore.localArchive || appStore.direct) return () => {}
  const onOnline = () => { if (navigator.onLine) queueSync() }
  const onProfileMutation = () => { void refreshArchiveProfile().catch(() => {}) }
  const onVisible = () => {
    // A quick return after a web edit must pull the new reminder schedule.
    // The small window only coalesces the native and document resume events.
    if (!document.hidden && Date.now() - foregroundSync >= 3_000) {
      foregroundSync = Date.now()
      queueSync()
    }
  }
  const unregister = watch(activeArchiveId, profile => {
    currentSyncConflict.value = null
    profileBinding.value = null
    stop()
    if (profile) void loadProfileBinding(profile,runToken).catch(() => {})
    foregroundSync = 0
    onVisible()
  }, { immediate: true })
  const unregisterResume = watch(nativeActive, active => { if (active) onVisible() })
  const unregisterAccount = watch(()=>cloudUser.value?.id,(owner,previous)=>{
    if (owner && owner !== previous) queueSync()
    if (!owner && !cloudBound.value) { stop(true); profileBinding.value = null }
  })
  window.addEventListener('online', onOnline)
  window.addEventListener('xingxuji:profile-mutation', onProfileMutation)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    unregister()
    unregisterResume()
    unregisterAccount()
    stop()
    window.removeEventListener('online', onOnline)
    window.removeEventListener('xingxuji:profile-mutation', onProfileMutation)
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
