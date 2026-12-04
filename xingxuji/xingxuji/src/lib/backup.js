import { localDate } from './dates.js'
import { normalizePhotoImages, photoBuckets, photoHttpUrl, recordPhotoImages } from './photoRecords.js'
import { normalizeTask, taskBackupRecord } from './taskRecords.js'
import { importantDayTypes } from './importantDays.js'
import { recordStatus, recordStatuses } from './wanxiang.js'
import { cleanSocialRecord } from './socialRecords.js'
import { cleanEssay } from './essay.js'

const modulesByKind = Object.freeze({
  focus: 'study_record',
  task: 'task',
  habit: 'habit',
  checkin: 'habit_checkins',
  countdown: 'countdown',
  book: 'book',
  exercise: 'sport',
  movie: 'movie',
  trip: 'travel',
  social: 'social',
  essay: 'essay',
})
const supportedKinds = Object.entries(modulesByKind)
const lifeModules = ['book', 'sport', 'movie', 'travel', 'social', 'essay']
const socialFields = ['id', 'kind', 'title', 'type', 'custom_type', 'people', 'contact_ids', 'record_date', 'calendar_date', 'location', 'cost', 'feeling', 'content', 'images', 'tags',
  'is_archived', 'created_at', 'updated_at']
const fields = [
  'id', 'kind', 'title', 'record_date', 'end_date', 'duration_sec', 'planned_sec',
  'mode', 'is_completed', 'end_reason', 'is_archived', 'archived_at',
  'status', 'notes', 'tags', 'parent_id', 'created_at', 'updated_at', 'payload',
]
const windowFields = ['check_window_start', 'check_window_end']
const checkinFields = [...windowFields, 'check_time', 'is_on_time']
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/
const wallTimePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?$/

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(value + 'T00:00:00Z')
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
}

function validTimestamp(value) {
  return typeof value === 'string' && timestampPattern.test(value)
    && validDate(value.slice(0, 10)) && Number.isFinite(Date.parse(value))
}

function validSeconds(value) {
  return Number.isInteger(value) && value >= 0 && value <= 2_147_483_647
}

function wallTimeSeconds(value) {
  const [hour, minute, second = 0] = value.split(':').map(Number)
  return hour * 3600 + minute * 60 + second
}

function habitFields(kind) {
  return kind === 'habit' ? windowFields : kind === 'checkin' ? checkinFields : []
}

function normalizeHabitFields(source, row) {
  const optional = habitFields(row.kind)
  if (!optional.length) return {}
  if (!optional.some(field => Object.hasOwn(source, field)) && !['on_time', 'late'].includes(row.status)) {
    if (row.kind === 'checkin') row.status = null
    return {}
  }
  const result = Object.fromEntries(optional.map(field => [field, source[field] ?? null]))
  const { check_window_start: start, check_window_end: end, check_time: checkTime, is_on_time: onTime } = result
  if ((start === null) !== (end === null) || (start !== null && (
    typeof start !== 'string' || typeof end !== 'string' || !wallTimePattern.test(start) || !wallTimePattern.test(end)
    || wallTimeSeconds(start) > wallTimeSeconds(end)))) {
    throw new Error('备份记录的习惯打卡时间段无效')
  }
  if (row.kind === 'checkin' && ((checkTime !== null && !validTimestamp(checkTime))
    || (start === null ? onTime !== null || row.status !== null
      : checkTime === null || typeof onTime !== 'boolean' || row.status !== (onTime ? 'on_time' : 'late')))) {
    throw new Error('备份记录的打卡时间或准时状态无效')
  }
  return result
}

function normalize(row, version, groupKind) {
  if(row?.kind==='essay' && (!groupKind||groupKind==='essay')) {
    if (!idPattern.test(row.id) || !validTimestamp(row.created_at) || !validTimestamp(row.updated_at)) throw new Error('备份中的随笔格式无效')
    return {...cleanEssay(row),id:row.id,kind:'essay',created_at:row.created_at,updated_at:row.updated_at,is_archived:Boolean(row.is_archived)}
  }
  if (row?.kind === 'social' && (!groupKind || groupKind === 'social')) {
    const createdAt = row.created_at ?? row.create_at
    const updatedAt = row.updated_at ?? createdAt
    if (!idPattern.test(row.id) || !validTimestamp(createdAt) || !validTimestamp(updatedAt)
      || (row.is_archived !== undefined && typeof row.is_archived !== 'boolean')) throw new Error('备份中的情谊记录格式无效')
    const clean = cleanSocialRecord({ ...row, record_date: row.record_date ?? row.entry_date })
    if (!Object.hasOwn(row, 'custom_type')) delete clean.custom_type
    return { ...clean, id: row.id.toLowerCase(), kind: 'social', created_at: createdAt, updated_at: updatedAt,
      created_record_date: localDate(new Date(createdAt)), is_archived: row.is_archived ?? Boolean(row.archived_at) }
  }
  const legacy = version === 1
  const createdAt = legacy ? row?.created_at ?? row?.create_at : row?.created_at
  if (!isObject(row) || !Object.hasOwn(modulesByKind, row.kind) || (groupKind && row.kind !== groupKind)
    || typeof row.id !== 'string' || !idPattern.test(row.id) || typeof row.title !== 'string'
    || !row.title.trim() || Array.from(row.title.trim()).length > 300
    || !validTimestamp(createdAt) || !validTimestamp(row.updated_at)) {
    throw new Error('备份记录缺少有效的标识、名称或时间')
  }
  const legacyMinutes = row.duration ?? row.duration_min ?? 0
  if (legacy && (typeof legacyMinutes !== 'number' || legacyMinutes < 0)) {
    throw new Error('旧版备份的时长数值无效')
  }
  const normalized = {
    ...row,
    id: row.id.toLowerCase(),
    title: row.title.trim(),
    created_at: createdAt,
    record_date: legacy
      ? (row.kind === 'focus' ? localDate(new Date(createdAt)) : row.entry_date)
      : row.record_date,
    duration_sec: legacy ? Math.round(legacyMinutes * 60) : row.duration_sec,
    planned_sec: legacy ? 0 : row.planned_sec,
    mode: legacy ? 'countdown' : row.mode,
    is_completed: legacy ? row.kind === 'focus' : row.is_completed,
    end_reason: legacy ? (row.kind === 'focus' ? 'auto' : 'manual') : row.end_reason,
    is_archived: legacy ? row.archived_at != null : row.is_archived,
    archived_at: row.archived_at ?? null,
    end_date: row.end_date ?? null,
    status: row.status ?? null,
    parent_id: row.parent_id ?? null,
    notes: row.notes ?? '',
    tags: row.tags ?? [],
    payload: row.payload ?? {},
  }
  const { kind, record_date, end_date, duration_sec, planned_sec, mode, end_reason } = normalized
  if (!(kind === 'task' && record_date === null && normalized.plan_date === null) && !validDate(record_date)
    || (end_date !== null && !validDate(end_date))
    || !validSeconds(duration_sec) || !validSeconds(planned_sec)
    || !['countdown', 'countup'].includes(mode) || !['auto', 'manual', 'abandoned'].includes(end_reason)
    || typeof normalized.is_completed !== 'boolean' || typeof normalized.is_archived !== 'boolean'
    || (normalized.archived_at !== null && (!normalized.is_archived || !validTimestamp(normalized.archived_at)))
    || typeof normalized.notes !== 'string' || !Array.isArray(normalized.tags)
    || !normalized.tags.every(tag => typeof tag === 'string') || !isObject(normalized.payload)
    || (normalized.status !== null && typeof normalized.status !== 'string')) {
    throw new Error('备份记录的日期、时长、归档或附加字段格式无效')
  }
  if ((kind === 'checkin') !== (normalized.parent_id !== null)
    || (normalized.parent_id !== null && (typeof normalized.parent_id !== 'string' || !idPattern.test(normalized.parent_id)))
    || (kind === 'countdown' && end_date === null)
    || (kind === 'task' && !['pending', 'completed', 'done', 'abandoned'].includes(normalized.status))) {
    throw new Error('备份记录的模块字段格式无效')
  }
  if (Object.hasOwn(recordStatuses,kind)) normalized.status=recordStatus(kind,normalized.status)
  if (normalized.parent_id) normalized.parent_id = normalized.parent_id.toLowerCase()
  if (kind === 'task') {
    const task = normalizeTask(normalized)
    if ((task.plan_date !== null && !validDate(task.plan_date)) || !['low', 'normal', 'high'].includes(task.priority)
      || (task.completed_at !== null && !validTimestamp(task.completed_at))) throw new Error('备份的任务日期或优先级无效')
    return task
  }
  if (normalized.is_archived && !normalized.archived_at) normalized.archived_at = normalized.updated_at
  const extra = normalizeHabitFields(row, normalized)
  const clean = { ...Object.fromEntries(fields.map(field => [field, normalized[field]])), ...extra }
  if (kind === 'countdown') {
    if (row.type !== undefined) {
      if (!Object.hasOwn(importantDayTypes, row.type)) throw new Error('备份的日子类型无效')
      clean.type = row.type
    }
    if (row.repeat_type !== undefined && !['none', 'yearly'].includes(row.repeat_type)) throw new Error('备份的日子重复方式无效')
    if (row.repeat_type !== undefined || mode === 'countup') clean.repeat_type = mode === 'countup' ? 'none' : row.repeat_type
  }
  if (kind === 'focus' && typeof row.task_id === 'string' && idPattern.test(row.task_id)) clean.task_id = row.task_id.toLowerCase()
  if (Object.hasOwn(photoBuckets, kind)) {
    if (Object.hasOwn(row, 'images') && !Array.isArray(row.images)) throw new Error('备份的照片列表格式无效')
    if (Array.isArray(row.images)) clean.images = normalizePhotoImages(row.images)
    else if (Array.isArray(clean.payload.images)) clean.images = normalizePhotoImages(clean.payload.images)
    clean.payload = { ...clean.payload }
    delete clean.payload.images
    if (kind === 'movie' && ('poster_url' in row || 'poster_url' in clean.payload || 'poster' in clean.payload)) {
      const poster = 'poster_url' in row ? row.poster_url : clean.payload.poster_url ?? clean.payload.poster
      clean.poster_url = photoHttpUrl(poster) || null
      delete clean.payload.poster_url
      delete clean.payload.poster
    }
    if (kind === 'book' && ('cover_url' in row || 'cover_url' in clean.payload)) {
      clean.cover_url = photoHttpUrl(row.cover_url ?? clean.payload.cover_url) || null
      delete clean.payload.cover_url
    }
  }
  clean.created_record_date = localDate(new Date(clean.created_at))
  return clean
}

export function createBackup(rows) {
  const modules = Object.fromEntries(supportedKinds.map(([, name]) => [name, []]))
  for (const row of rows) {
    if (!Object.hasOwn(modulesByKind, row.kind)) throw new Error('备份含未知记录类型')
    if (row.kind === 'task') {
      modules.task.push(taskBackupRecord(normalizeTask(row)))
      continue
    }
    if (row.kind === 'essay') {
      modules.essay.push({...cleanEssay(row),id:row.id,kind:'essay',created_at:row.created_at,updated_at:row.updated_at,is_archived:row.is_archived})
      continue
    }
    if (row.kind === 'social') {
      modules.social.push(Object.fromEntries(socialFields.map(field => [field, row[field]])))
      continue
    }
    const entry = Object.fromEntries([...fields, ...habitFields(row.kind)]
      .filter(field => row[field] !== undefined).map(field => [field, row[field]]))
    if (Object.hasOwn(photoBuckets, row.kind)) entry.images = recordPhotoImages(row)
    if (row.kind === 'movie') entry.poster_url = photoHttpUrl(row.poster_url ?? row.payload?.poster_url ?? row.payload?.poster) || null
    if (row.kind === 'book') entry.cover_url = photoHttpUrl(row.cover_url ?? row.payload?.cover_url) || null
    if (row.kind === 'countdown') {
      entry.type = row.type ?? 'other'
      entry.repeat_type = row.mode === 'countup' ? 'none' : row.repeat_type ?? 'none'
    }
    if (row.kind === 'focus' && row.task_id) entry.task_id = row.task_id
    modules[modulesByKind[row.kind]].push(entry)
  }
  const wanxiang = Object.fromEntries(lifeModules.map(name => [name, modules[name]]))
  for (const name of lifeModules) delete modules[name]
  return { version: 2, exportedAt: new Date().toISOString(), modules: { ...modules, wanxiang } }
}

export function parseBackup(backup) {
  if (!isObject(backup) || ![1, 2].includes(backup.version)) throw new Error('此文件不是支持的星序集备份版本')
  let rows
  if (backup.version === 1) {
    if (!Array.isArray(backup.entries)) throw new Error('旧版备份缺少记录列表')
    rows = backup.entries.map(row => normalize(row, 1))
  } else {
    if (!isObject(backup.modules)) throw new Error('备份缺少模块或存在无法识别的模块')
    const groups = { ...backup.modules }
    const nestedKey = Object.hasOwn(groups, 'wanxiang') ? 'wanxiang' : Object.hasOwn(groups, 'liuyin') ? 'liuyin' : null
    if (nestedKey) {
      const life = groups[nestedKey]
      if (!isObject(life) || Object.keys(life).some(key => !lifeModules.includes(key))
        || lifeModules.some(key => Object.hasOwn(groups, key))) throw new Error('备份中的留痕分组无效')
      delete groups[nestedKey]
      Object.assign(groups, life)
    }
    if (!Object.hasOwn(groups, 'social')) groups.social = []
    if (!Object.hasOwn(groups, 'essay')) groups.essay = []
    if (Object.keys(groups).length !== supportedKinds.length || supportedKinds.some(([, name]) => !Array.isArray(groups[name]))) {
      throw new Error('备份缺少模块或存在无法识别的模块')
    }
    rows = supportedKinds.flatMap(([kind, name]) => groups[name].map(row => normalize(row, 2, kind)))
  }
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new Error('备份内有重复的记录标识')
  return rows
}

function naturalKey(row) {
  const title = row.title.trim().toLowerCase()
  if (row.kind === 'task') return JSON.stringify(['task', row.plan_date, title])
  const text = field => String(row.payload?.[field] ?? '').trim().toLowerCase()
  const key = [row.kind, row.record_date]
  switch (row.kind) {
    case 'social':
      return JSON.stringify([...key, title, row.type, microseconds(row.created_at)])
    case 'checkin':
      return JSON.stringify([...key, row.parent_id])
    case 'focus':
      return JSON.stringify([...key, title, microseconds(row.created_at), row.mode])
    case 'exercise':
      return JSON.stringify([...key, title, microseconds(row.created_at)])
    case 'book':
      return JSON.stringify([...key, title, text('author')])
    case 'movie':
      return JSON.stringify([...key, title, microseconds(row.created_at), text('director')])
    case 'countdown':
    case 'trip':
      return JSON.stringify([...key, title, row.end_date])
    default:
      return JSON.stringify([...key, title])
  }
}

function microseconds(timestamp) {
  const fraction = timestamp.match(/\.(\d+)/)?.[1] ?? ''
  const remainder = fraction.slice(3, 6).padEnd(3, '0')
  return Date.parse(timestamp) * 1000 + Number(remainder)
}

export function mergeBackup(current, incoming) {
  const rows = [...current]
  const positions = new Map(rows.map((row, index) => [row.id, index]))
  const identities = new Map()
  function indexNatural(key, position) {
    if (!identities.has(key)) identities.set(key, new Set())
    identities.get(key).add(position)
  }
  rows.forEach((row, position) => indexNatural(naturalKey(row), position))
  const habitIds = new Map()
  const taskIds = new Map()
  let changed = 0
  const priority = row => row.kind === 'task' ? -1 : row.kind === 'checkin' ? 1 : 0
  const ordered = [...incoming].sort((a, b) =>
    priority(a) - priority(b) || a.id.localeCompare(b.id))
  for (const entry of ordered) {
    const row = { ...entry }
    if (row.kind === 'checkin') {
      row.parent_id = habitIds.get(row.parent_id) ?? row.parent_id
      if (rows[positions.get(row.parent_id)]?.kind !== 'habit') throw new Error('备份内的打卡缺少同账户习惯')
    }
    if (row.kind === 'focus' && row.task_id) row.task_id = taskIds.get(row.task_id) ?? row.task_id
    const natural = naturalKey(row)
    const byId = positions.get(row.id)
    if (byId !== undefined && rows[byId].kind !== row.kind) throw new Error('记录标识与现有模块冲突')
    let duplicate = -1
    for (const index of identities.get(natural) ?? []) {
      if (index !== byId && (duplicate < 0 || rows[index].id < rows[duplicate].id)) duplicate = index
    }
    if (byId !== undefined && duplicate >= 0 && row.kind === 'checkin') continue
    const match = byId ?? duplicate
    if (match < 0) {
      positions.set(row.id, rows.length)
      indexNatural(natural, rows.length)
      rows.push(row)
      changed += 1
    } else {
      row.id = rows[match].id
      if (microseconds(row.updated_at) > microseconds(rows[match].updated_at)) {
        const previous = rows[match]
        if (row.kind === 'social' && row.type === 'other' && !Object.hasOwn(row, 'custom_type')) {
          row.custom_type = previous.custom_type ?? null
        }
        if (row.kind === 'focus' && previous.task_id) row.task_id = previous.task_id
        if (Object.hasOwn(photoBuckets, row.kind) && !Object.hasOwn(row, 'images')) row.images = recordPhotoImages(previous)
        if (row.kind === 'movie' && !Object.hasOwn(row, 'poster_url')) row.poster_url = previous.poster_url
        if (row.kind === 'book' && !Object.hasOwn(row, 'cover_url')) row.cover_url = previous.cover_url
        if (row.kind === 'countdown') {
          row.type ??= previous.type ?? 'other'
          row.repeat_type ??= previous.repeat_type ?? 'none'
        }
        for (const field of habitFields(row.kind)) {
          if (!Object.hasOwn(row, field) && Object.hasOwn(previous, field)) row[field] = previous[field]
        }
        if (row.kind === 'checkin' && !Object.hasOwn(entry, 'check_time')) row.status = previous.status ?? null
        if (row.kind === 'habit') {
          for (const field of ['icon', 'reminder_enabled', 'remind_time']) {
            if (!Object.hasOwn(row.payload, field) && Object.hasOwn(previous.payload ?? {}, field)) {
              row.payload = { ...row.payload, [field]: previous.payload[field] }
            }
          }
        }
        identities.get(naturalKey(previous)).delete(match)
        indexNatural(natural, match)
        rows[match] = row
        changed += 1
      } else if (row.kind === 'focus' && row.task_id && !rows[match].task_id) {
        rows[match] = { ...rows[match], task_id: row.task_id }
      }
    }
    if (entry.kind === 'habit') habitIds.set(entry.id, row.id)
    if (entry.kind === 'task') taskIds.set(entry.id, row.id)
  }
  return { rows, changed }
}
