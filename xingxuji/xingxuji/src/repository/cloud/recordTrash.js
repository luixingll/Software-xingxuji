import { requestWithTimeout } from '../../utils/requestWithTimeout.js'

export const webTrashModules = Object.freeze({
  study_record:'专注记录',book_record:'阅读',sport_record:'运动',movie_record:'观影',travel_record:'旅行',social_record:'情谊',
  essay_record:'随笔',diary_entry:'日记',wishlist:'愿望',wishlist_logs:'愿望留痕',contacts:'好友录',
})
export const webTrashPageSize = 20
const retention = 30 * 24 * 60 * 60 * 1000
const cutoff = () => new Date(Date.now()-retention).toISOString()

export async function listWebRecordTrash(client,owner,page,entities=Object.keys(webTrashModules)) {
  const start = (page-1)*webTrashPageSize
  const { data,error,count } = await requestWithTimeout(signal => client.from('archive_sync_records')
    .select('entity,uuid,version_at,deleted_at,payload',{ count:'exact' })
    .eq('user_id',owner).in('entity',entities).gte('deleted_at',cutoff())
    .or('payload->>archive_purged.is.null,payload->>archive_purged.neq.true')
    .order('deleted_at',{ ascending:false }).order('entity').order('uuid')
    .range(start,start+webTrashPageSize-1).abortSignal(signal))
  if (error && error.code!=='PGRST103') throw error
  return { rows:data ?? [],total:count ?? 0 }
}

export async function changeWebRecordTrash(client,row,purge) {
  if (!Object.hasOwn(webTrashModules,row.entity) ||
      !(Date.parse(row.deleted_at) >= Date.parse(cutoff())) || row.payload?.archive_purged) {
    throw new Error('这条记录已超过回收期限，请刷新后重试。')
  }
  const { data,error } = await requestWithTimeout(signal => client.rpc('push_archive_change_checked',{
    p_entity:row.entity,p_uuid:row.uuid,p_base_at:row.version_at,p_version_at:new Date().toISOString(),
    p_deleted_at:purge ? row.deleted_at : null,p_payload:purge ? {archive_purged:true} : row.payload,
  }).abortSignal(signal))
  if (error?.code==='23503') throw new Error('请先恢复关联的记录，再恢复此条记录。')
  if (error) throw new Error('操作暂时无法完成，请稍后重试。')
  if (!data?.record || data.conflict) throw new Error('这条记录已在其他设备修改，请刷新后重试。')
}
