import { supabase } from '../../lib/supabase.js'
import { saveEntry, deleteEntry, saveSocialRecord, deleteSocialRecord, dashboardSummary, saveTask, removeTask } from '../../lib/data.js'
import { saveDiaryDay, deleteDiary } from '../../lib/diaryData.js'
import { saveWish, saveWishLog, deleteWish, deleteWishLog } from '../../lib/wishlistData.js'
import { recordColumns } from './columns.js'
import { PAGE_SIZE } from '../../lib/paging.js'
import { entryKinds, isModule, uuidPattern, type RecordRepository } from '../types'

const separate = ['profiles', 'diary_entry', 'social_record', 'tasks', 'wishlist', 'wishlist_logs']
const checks = result => {
  if (result.error) throw new Error(result.error.message)
  return result.data
}
async function lookup(id) {
  if (!uuidPattern.test(id)) return null
  for (const table of ['entries', ...separate]) {
    const row = checks(await supabase.from(table).select(recordColumns[table]).eq('id', id).maybeSingle())
    if (row) return { table, row }
  }
  return null
}
export const cloudRepository: RecordRepository = {
  async listRecords(table, { offset = 0, limit = PAGE_SIZE, archived = false } = {}) {
    limit = Math.min(200, Math.max(1, Math.trunc(limit) || PAGE_SIZE))
    offset = Math.max(0, Math.trunc(offset) || 0)
    if (separate.includes(table)) {
      const date = { tasks: 'plan_date', diary_entry: 'entry_date', social_record: 'record_date' }[table] ?? 'created_at'
      let query = supabase.from(table).select(recordColumns[table]).order(date, { ascending: false }).range(offset, offset + limit - 1)
      if (!['profiles', 'wishlist_logs'].includes(table)) query = query.eq('is_archived', archived)
      return checks(await query)
    }
    if (!entryKinds[table]) return []
    return checks(await supabase.from('entries').select(recordColumns.entries).eq('kind', entryKinds[table]).eq('is_archived', archived)
      .order('record_date', { ascending: false }).range(offset, offset + limit - 1))
  },
  async getRecord(id) { return (await lookup(id))?.row ?? null },
  async addRecord(table, data) {
    if (table === 'social_record') return saveSocialRecord({ ...data, id: data.id ?? crypto.randomUUID() }, true)
    if (table === 'tasks') return saveTask(data)
    if (table === 'diary_entry') return saveDiaryDay({ id: data.id ?? crypto.randomUUID(), day: data.entry_date, updatedAt: null, draft: data })
    if (table === 'wishlist') return saveWish(data.id ?? crypto.randomUUID(), data, data.photos ?? [], true)
    if (table === 'wishlist_logs') return saveWishLog({ id: data.id ?? crypto.randomUUID(), wishId: data.wish_id,
      content: data.content ?? '', photos: data.image_urls ?? [], mode: 'progress' })
    if (!isModule(table) || !entryKinds[table]) throw new Error('请从对应模块编辑此类记录。')
    return saveEntry({ ...data, kind: entryKinds[table], id: data.id ?? crypto.randomUUID() }, { create: true })
  },
  async updateRecord(id, patch) {
    const found = await lookup(id)
    if (!found) throw new Error('找不到记录。')
    const { table, row } = found
    if (table === 'entries') return saveEntry({ ...row, ...patch, id, kind: row.kind, expectedUpdatedAt: row.updated_at })
    if (table === 'tasks') return saveTask({ ...patch, id, expectedUpdatedAt: row.updated_at })
    if (table === 'social_record') return saveSocialRecord({ ...row, ...patch, id, expectedUpdatedAt: row.updated_at })
    const { id: _id, user_id: _owner, ...fields } = patch
    const query = supabase.from(table).update(fields).eq('id', id)
    const saved = checks(await (row.updated_at ? query.eq('updated_at', row.updated_at) : query).select(recordColumns[table]).maybeSingle())
    if (!saved) throw new Error('记录已在别处更新，请重新打开。')
    return saved
  },
  async removeRecord(id) {
    const found = await lookup(id)
    if (!found) throw new Error('找不到记录。')
    const { table, row } = found
    if (table === 'entries') { await deleteEntry(id); return }
    if (table === 'social_record') { await deleteSocialRecord(id); return }
    if (table === 'tasks') { await removeTask(id); return }
    if (table === 'diary_entry') { await deleteDiary(row); return }
    if (table === 'wishlist') { await deleteWish(id); return }
    if (table === 'wishlist_logs') { await deleteWishLog(row.wish_id,id); return }
    throw new Error('请从账号设置管理个人资料。')
  },
  async restoreRecord() { throw new Error('网页端使用现有归档和备份。') },
  async statSummary({ from = '0001-01-01', to = '9999-12-31' } = {}) {
    return checks(await supabase.rpc('stat_summary_for_range',{p_from:from,p_to:to}))
  },
}
