import { localDate } from '../../lib/dates.js'
import { recordStatus, recordStatuses } from '../../lib/wanxiang.js'
import { entryKinds, type Entity, type ModuleName, type StoredRow, type SyncState } from '../types'

const datePattern = /^\d{4}-\d{2}-\d{2}$/
const date = (value: unknown) => typeof value === 'string' && datePattern.test(value) ? value : null
const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null
export const stamp = (after?: string | null) => new Date(Math.max(Date.now(), (Date.parse(after ?? '') || 0) + 1)).toISOString()
export const parseRow = (row: StoredRow): Entity => JSON.parse(row.data)
export const purgedRecordData = JSON.stringify({ archive_purged: true })

export function purgedRecord(row: StoredRow): StoredRow {
  const { uuid, profile_id, created_at, updated_at, deleted_at, sync_state, base_version } = row
  return { uuid, profile_id, created_at, updated_at, deleted_at, sync_state, base_version,
    record_date: null, recovered_at: null, parent_uuid: null, is_archived: 0, duration_sec: 0, data: purgedRecordData }
}

export const toEntity = (table: ModuleName, row: StoredRow): Entity => {
  const data = parseRow(row)
  const kind = entryKinds[table]
  return { ...data, id: table === 'profiles' ? 'demo' : row.uuid,
    ...(kind ? { kind } : {}),
    ...(Object.hasOwn(recordStatuses,kind) ? {status:recordStatus(kind,data.status)} : {}),
    ...(entryKinds[table] ? { record_date: row.record_date } : {}),
    is_archived: Boolean(row.is_archived), created_at: row.created_at, updated_at: row.updated_at,
    ...(row.recovered_at ? { recovered_at: row.recovered_at } : {}) }
}

export function toStored(table: ModuleName, profile: string, uuid: string, entity: Entity, state: SyncState,
  previous?: StoredRow | null, preserveTime = false): StoredRow {
  const { user_id: _cloudOwner, deleted_at: _deleted, sync_state: _state, profile_id: _profile, ...data } = entity
  const created_at = timestamp(data.created_at) ?? previous?.created_at ?? stamp()
  const updated_at = preserveTime ? timestamp(data.updated_at) ?? created_at : stamp(previous?.updated_at)
  data.id = table === 'profiles' ? 'demo' : uuid
  data.created_at = created_at
  data.updated_at = updated_at
  const duration = Math.max(0, Math.trunc(Number(data.duration_sec ?? (Number(data.duration_min ?? data.duration ?? 0) * 60)) || 0))
  delete data.duration
  delete data.duration_min
  if (table === 'study_record' || table === 'sport_record') data.duration_sec = duration
  const { payload = {} } = data
  const kind = entryKinds[table]
  if (Object.hasOwn(recordStatuses,kind)) data.status = recordStatus(kind,data.status)
  return {
    ...data, uuid, profile_id: profile,
    record_date: table === 'tasks' && data.plan_date === null ? null :
      date(data.plan_date ?? data.entry_date ?? data.record_date) ?? localDate(new Date(created_at)),
    created_at, updated_at, deleted_at: null, is_archived: data.is_archived ? 1 : 0, sync_state: state,
    base_version: previous?.base_version ?? null,
    recovered_at: timestamp(data.recovered_at) ?? previous?.recovered_at ?? null,
    parent_uuid: data.parent_id ?? data.wish_id ?? null, duration_sec: duration,
    frequency: payload.frequency ?? data.frequency,
    subject: data.subject ?? payload.subject ?? '',
    author: data.author ?? payload.author,
    distance: data.distance ?? payload.distance,
    calories: data.calories ?? payload.calories,
    translator: data.translator ?? payload.translator,
    publisher: data.publisher ?? payload.publisher,
    actors: data.actors ?? payload.actors,
    expenses: data.expenses ?? payload.expenses,
    packing_list: data.packing_list ?? payload.packing_list,
    rating: data.rating ?? payload.rating,
    solar_date: data.solar_date ?? data.end_date,
    people: JSON.stringify(data.people ?? []),
    data: JSON.stringify(data),
  }
}

export function sqlValue(value: unknown): string | number | null {
  if (value == null) return null
  if (typeof value === 'boolean') return Number(value)
  if (typeof value === 'string' || typeof value === 'number') return value
  return JSON.stringify(value)
}
