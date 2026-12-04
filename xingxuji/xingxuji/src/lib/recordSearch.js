import { supabase, user } from './supabase.js'

export const searchKinds = {
  task:'待办任务', focus:'专注记录', habit:'习惯', checkin:'打卡', countdown:'重要日',
  book:'阅读', exercise:'运动', movie:'观影', trip:'旅行', social:'人间留味', essay:'随笔', diary:'日记', wish:'愿望',
}
export const searchSize = 20

export function recordTarget({ kind, id, day }) {
  if (kind === 'task') return { name:'study', query:{ task:id } }
  if (kind === 'diary') return { name:'diary', query:{ day } }
  if (kind === 'wish') return { name:'wishlist', query:{ wish:id } }
  if (kind === 'essay' || kind === 'social') return { name:kind, params:{ id } }
  if (['book','exercise','movie','trip'].includes(kind)) return { name:'record-photo-detail', params:{ kind,id } }
  return { name:'search-record', params:{ kind,id } }
}

export async function searchRecords({ term, kind = '', year = '', page = 1, signal }) {
  const query = Array.from(term.trim()).slice(0,100).join('')
  if (!query) return []
  if (!supabase) return (await import('../repository/local/recordLookup.ts')).sqliteSearch(query,kind,year,page)
  const request = supabase.rpc('search_owned_records',{ p_term:query, p_kind:kind || null, p_year:Number(year) || null, p_page:page })
  if (signal) request.abortSignal(signal)
  const { data,error } = await request
  if (error) throw error
  return data
}

export async function readSearchDetail(kind,id) {
  if (!['focus','habit','checkin','countdown'].includes(kind)) return null
  if (!supabase) return (await import('../repository/local/recordLookup.ts')).sqliteSearchDetail(kind,id)
  const { data,error } = await supabase.from('entries').select('kind,title,record_date,end_date,duration_sec,notes,payload,is_archived')
    .eq('user_id',user.value.id).eq('id',id).eq('kind',kind).maybeSingle()
  if (error) throw error
  return data
}
