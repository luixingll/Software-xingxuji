import { openArchiveDb } from './db'
import { notifyDefaults, notifyPatch, shiftNotifyDay } from '../../../supabase/functions/_shared/notify-rules.js'

let schema: Promise<unknown> | undefined
function ensure() {
  schema ??= openArchiveDb().then(db => db.transaction(async tx => {
    await tx.execute(`CREATE TABLE IF NOT EXISTS notify_settings (
      profile_id TEXT PRIMARY KEY, user_id TEXT, data TEXT NOT NULL CHECK(json_valid(data)), updated_at TEXT NOT NULL)`)
    await tx.execute(`CREATE TABLE IF NOT EXISTS notify_logs (
      id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, user_id TEXT, notify_type TEXT NOT NULL DEFAULT 'local',
      ref_id TEXT NOT NULL, title TEXT NOT NULL, plan_time TEXT, send_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('sent','failed','skipped')), errcode INTEGER, error_msg TEXT, deferred_reason TEXT,
      created_at TEXT NOT NULL, UNIQUE(profile_id,notify_type,ref_id,send_date))`)
    await tx.execute('CREATE INDEX IF NOT EXISTS notify_local_recent ON notify_logs(profile_id,created_at DESC)')
  })).catch(error => { schema = undefined; throw error })
  return schema
}

export async function localNotifySettings(profile: string) {
  await ensure()
  const [row] = await (await openArchiveDb()).select<{data:string}>('SELECT data FROM notify_settings WHERE profile_id=?',[profile])
  const value = row ? JSON.parse(row.data) : {}
  const settings = { ...notifyDefaults }
  for (const key of Object.keys(settings)) {
    if (Object.hasOwn(value, key)) try { Object.assign(settings, notifyPatch({[key]:value[key]})) } catch { /* Use the default for an invalid legacy field. */ }
  }
  return { ...settings, wechat_enabled:false }
}

async function editLocalNotifyData(profile: string, edit: (value: any) => void) {
  await ensure()
  const db = await openArchiveDb()
  await db.transaction(async tx => {
    const [current] = await tx.select<{data:string}>('SELECT data FROM notify_settings WHERE profile_id=?',[profile])
    const next = current ? JSON.parse(current.data) : {}
    edit(next)
    await tx.execute(`INSERT INTO notify_settings(profile_id,data,updated_at) VALUES(?,?,?)
      ON CONFLICT(profile_id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at`,[profile,JSON.stringify(next),new Date().toISOString()])
  })
}

export function writeLocalNotifySettings(profile: string, values, account = '') {
  const { wechat_enabled: _cloudOnly, ...data } = notifyPatch(values)
  return editLocalNotifyData(profile, next => {
    Object.assign(next, data)
    const { local_fallback: _deviceOnly, ...shared } = data
    if (account && Object.keys(shared).length) {
      next.cloud_pending ??= {}
      next.cloud_pending[account] = { ...next.cloud_pending[account], ...shared }
    }
  })
}

export async function localNotifyPending(profile: string, account: string) {
  if (!profile || !account) return {}
  await ensure()
  const [row] = await (await openArchiveDb()).select<{data:string}>('SELECT data FROM notify_settings WHERE profile_id=?',[profile])
  return notifyPatch(row ? JSON.parse(row.data).cloud_pending?.[account] : {})
}

export function ackLocalNotifySettings(profile: string, account: string, sent) {
  return editLocalNotifyData(profile, next => {
    const queued = next.cloud_pending?.[account]
    if (!queued) return
    for (const [key, value] of Object.entries(sent)) if (queued[key] === value) delete queued[key]
    if (!Object.keys(queued).length) delete next.cloud_pending[account]
  })
}

export async function localNotifyTargets(profile: string, first: string, last: string) {
  const db = await openArchiveDb()
  const [tasks, habits, checkins] = await Promise.all([
    db.select(`SELECT uuid AS id,title,record_date AS plan_date,status,json_extract(data,'$.remind_time') AS remind_time
      FROM tasks WHERE profile_id=? AND status='pending' AND is_archived=0 AND deleted_at IS NULL AND record_date BETWEEN ? AND ?`,[profile,first,last]),
    db.select(`SELECT uuid AS id,title,record_date,frequency,check_window_start,check_window_end,json_extract(data,'$.payload') AS data
      FROM habit WHERE profile_id=? AND is_archived=0 AND deleted_at IS NULL AND record_date<=?`,[profile,last]),
    db.select(`SELECT parent_uuid AS parent_id,record_date FROM habit_checkins
      WHERE profile_id=? AND is_archived=0 AND deleted_at IS NULL AND record_date BETWEEN ? AND ?`,[profile,shiftNotifyDay(first,-6),last]),
  ])
  return { tasks, habits:habits.map(({data,...row}) => ({...row,payload:data ? JSON.parse(data as string) : {}})),checkins }
}

export async function localNotifyHistory(profile: string, first: string) {
  await ensure()
  return (await openArchiveDb()).select('SELECT * FROM notify_logs WHERE profile_id=? AND send_date>=? ORDER BY created_at DESC',[profile,first])
}

export async function localNotifyClaim(profile: string, notice, status = 'skipped', message = '已交由系统处理') {
  await ensure()
  const db = await openArchiveDb()
  return db.transaction(async tx => {
    const [row] = await tx.select('SELECT id FROM notify_logs WHERE profile_id=? AND ref_id=? AND send_date=?',[profile,notice.key,notice.day])
    if (row) return false
    const createdAt = Number.isFinite(notice.deliveredAt) ? new Date(notice.deliveredAt).toISOString() : new Date().toISOString()
    await tx.execute(`INSERT INTO notify_logs(id,profile_id,ref_id,title,plan_time,send_date,status,error_msg,deferred_reason,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,[crypto.randomUUID(),profile,notice.key,notice.body,new Date(notice.at).toISOString(),notice.day,
      status,message || null,notice.reason || null,createdAt])
    return true
  })
}

export async function localNotifyFinish(profile: string, notice, status: string, message?: string) {
  await localNotifyClaim(profile,notice,status,message || '')
  await (await openArchiveDb()).execute('UPDATE notify_logs SET status=?,error_msg=? WHERE profile_id=? AND ref_id=? AND send_date=?',
    [status,message ?? null,profile,notice.key,notice.day])
}
