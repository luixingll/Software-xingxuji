import {categoryField} from '../lib/categories.js'
import { activeArchiveId, archiveChanged, assertArchive, localRepository, notifyMutation, reloadLocalArchive,
  runLocalWrite, writeState, writeStored } from './local/index'
import { openArchiveDb } from './local/db'
import { toEntity, toStored } from './local/model'
import { uuidPattern, type StoredRow } from './types'
import { cleanEssay } from '../lib/essay.js'
import { RECORD_PAGE_SIZE } from '../lib/data.js'
import { supabase } from '../lib/supabase.js'
import { discardRecordPhotos, flushPhotoCleanup, localRecordPhotoAvailable } from '../lib/photos.js'
import { photoPathMatches } from '../lib/photoRecords.js'

const columns='id,category_id,uuid,title,content,tags,images,calendar_date,record_date,is_archived,deleted_at,created_at,updated_at'
const mapped=row=>({...row,kind:'essay'})
const checked=({data,error})=>{
  if (error) throw new Error(error.message)
  return data
}

export async function listEssays({ view='active', categoryId=null, dateFrom=null, dateTo=null, page=1 }={}) {
  const size=RECORD_PAGE_SIZE
  const start=(Math.max(1,Math.floor(Number(page))||1)-1)*size
  const profile=activeArchiveId.value
  if (!profile) {
    let request=supabase.from('essay_record').select(columns,{count:'exact'})
    if(view==='trash') request=request.gte('deleted_at',new Date(Date.now()-30*86_400_000).toISOString())
    else request=request.is('deleted_at',null).eq('is_archived',view==='archived')
    if(categoryId) request=request.eq('category_id',categoryId)
    if(dateFrom) request=request.gte('record_date',dateFrom)
    if(dateTo) request=request.lte('record_date',dateTo)
    const result=await request.order('record_date',{ascending:false}).order('created_at',{ascending:false}).order('id').range(start,start+size-1)
    if(result.error?.code==='PGRST103') return {total:0,rows:[]}
    return {total:result.count??0,rows:checked(result).map(mapped)}
  }
  const db=await openArchiveDb()
  const state=view==='trash'?"julianday(deleted_at)>=julianday('now','-30 days')":"deleted_at IS NULL AND is_archived=?"
  const args=[profile,...(view==='trash'?[]:[Number(view==='archived')]),dateFrom??'0001-01-01',dateTo??'9999-12-31',categoryId,categoryId]
  const predicate=`profile_id=? AND ${state} AND record_date BETWEEN ? AND ? AND (? IS NULL OR json_extract(data,'$.category_id')=?)`
  const [[count],rows]=await Promise.all([
    db.select<{count:number}>(`SELECT count(*) AS count FROM essay_record WHERE ${predicate}`,args),
    db.select<StoredRow>(`SELECT * FROM essay_record WHERE ${predicate} ORDER BY record_date DESC,created_at DESC,uuid LIMIT ? OFFSET ?`,
      [...args,size,start]),
  ])
  return {total:count.count,rows:rows.map(row=>toEntity('essay_record',row))}
}

export async function readEssay(id) {
  if(!uuidPattern.test(id)) return null
  const profile=activeArchiveId.value
  if(!profile) {
    const row=checked(await supabase.from('essay_record').select(columns).eq('id',id).is('deleted_at',null).maybeSingle())
    return row?mapped(row):null
  }
  const [row]=await (await openArchiveDb()).select<StoredRow>(
    'SELECT * FROM essay_record WHERE uuid=? AND profile_id=? AND deleted_at IS NULL',[id,profile])
  return row?toEntity('essay_record',row):null
}

export async function saveEssay(input,{create=false}={}) {
  const id=input.id??crypto.randomUUID()
  if(!uuidPattern.test(id)) throw new Error('随笔标识无效。')
  const data={...cleanEssay(input),...categoryField(input)}
  const profile=activeArchiveId.value
  if(!profile) {
    const table=supabase.from('essay_record')
    const query=create?table.insert({id,...data}):table.update(data).eq('id',id).is('deleted_at',null).eq('updated_at',input.expectedUpdatedAt)
    const row=checked(await query.select(columns).maybeSingle())
    if(!row) throw new Error('随笔已更新，请重新打开。')
    archiveChanged()
    void flushPhotoCleanup(id).catch(()=>{})
    return mapped(row)
  }
  return runLocalWrite(async()=>{
    assertArchive(profile)
    for(const {path} of data.images) if(!photoPathMatches(path,'demo',id)||!await localRecordPhotoAvailable('essay',path)) throw new Error('照片尚未保存，请重新上传。')
    const db=await openArchiveDb()
    const {saved,removed}=await db.transaction(async tx=>{
      const [old]=await tx.select<StoredRow>('SELECT * FROM essay_record WHERE uuid=? AND profile_id=?',[id,profile])
      if(create ? Boolean(old) : !old||old.deleted_at||old.updated_at!==input.expectedUpdatedAt) throw new Error('随笔已更新，请重新打开。')
      const prior=old?toEntity('essay_record',old):null
      const state=await writeState(tx,profile)
      const next=toStored('essay_record',profile,id,{...prior,...data},state,old)
      const retained=new Set(data.images.map(photo=>photo.path))
      const removed=(prior?.images??[]).filter(photo=>!retained.has(photo.path))
      await writeStored(tx,'essay_record',next)
      return {saved:toEntity('essay_record',next),removed}
    })
    await reloadLocalArchive(profile)
    archiveChanged()
    notifyMutation()
    if(removed.length) await discardRecordPhotos('essay',id,removed).catch(()=>{})
    return saved
  })
}

export async function changeEssay(row, action) {
  if(!uuidPattern.test(row.id)) throw new Error('随笔标识无效。')
  const patch=action==='delete'?{deleted_at:new Date().toISOString()}:action==='restore'?{deleted_at:null}:{is_archived:!row.is_archived}
  if(activeArchiveId.value) {
    if(action==='delete') return localRepository.removeRecord(row.id)
    if(action==='restore') return localRepository.restoreRecord(row.id)
    return localRepository.updateRecord(row.id,{...patch,expectedUpdatedAt:row.updated_at})
  }
  const changed=checked(await supabase.from('essay_record').update(patch).eq('id',row.id).eq('updated_at',row.updated_at)
    .select('id').maybeSingle())
  if(!changed) throw new Error('随笔已更新，请刷新重试。')
  archiveChanged()
}
