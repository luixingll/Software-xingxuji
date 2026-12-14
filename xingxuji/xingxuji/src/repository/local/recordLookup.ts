import { openArchiveDb } from './db'
import { activeArchiveId } from './activeArchive'
import { entryTables } from '../types'
import { isLocked } from '../../lib/privacy.js'
import { searchSize } from '../../lib/recordSearch.js'

const tables = { ...entryTables, diary:'diary_entry', wish:'wishlist' }
const fields = ['note','notes','content','description','tags','people','subject','author','payload.author',
  'payload.director','payload.city','payload.destination','payload.companions','payload.review','payload.itinerary']
const descriptions = ['note','notes','content','description','payload.review','payload.itinerary']
const json = (key: string) => `nullif(trim(json_extract(data,'$.${key}')),'')`
const text = (keys: string[]) => keys.map(key => `coalesce(${json(key)},'')`).join(" || ' ' || ")
const day = "coalesce(record_date,date(created_at,'+8 hours'))"

function scopedRecordRows(kinds: string[]) {
  return kinds.filter(kind=>!isLocked(kind) && kind !== 'contact' && Object.hasOwn(tables,kind)).map(kind => `
    select uuid as id,'${kind}' as kind,${day} as day,created_at,is_archived,
    coalesce(${json('title')},'未命名记录') as title,
    coalesce(${descriptions.map(json).join(',')},'') as body, ${text(fields)} as searchable
    from ${tables[kind]} where profile_id=(select owner from scope) and deleted_at is null
    ${kind==='diary' ? 'and coalesce(is_private,0)=0' : ''}`).join(' union all ')
}

export async function sqliteSearch(term: string, kind: string, year: string, page: number) {
  const kinds = kind ? [kind] : Object.keys(tables)
  const rows = scopedRecordRows(kinds)
  if (!rows) return []
  return (await openArchiveDb()).select(`
    with scope(owner,term,first,finish) as (values(?,lower(?),?,?)), records as (${rows})
    select id,kind,day,title,is_archived,substr(body,max(1,instr(lower(body),term)-25),140) as snippet
    from records,scope where (first is null or (day>=first and day<finish))
      and (instr(lower(title),term)>0 or instr(lower(searchable),term)>0)
    order by (instr(lower(title),term)>0) desc,day desc,created_at desc,kind,id desc limit ? offset ?`,
    [activeArchiveId.value,term,year ? year+'-01-01' : null,year ? (Number(year)+1)+'-01-01' : null,searchSize+1,(page-1)*searchSize])
}

export async function sqliteSearchDetail(kind: string, id: string) {
  const [row] = await (await openArchiveDb()).select(
    `select data,record_date,is_archived,duration_sec from ${entryTables[kind]} where uuid=? and profile_id=? and deleted_at is null`,
    [id,activeArchiveId.value])
  return row ? { ...JSON.parse(row.data as string), ...row,kind } : null
}
