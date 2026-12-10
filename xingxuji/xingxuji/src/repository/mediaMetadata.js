import { archiveCloudSession, cloudUser, supabase, supabaseUrl } from '../lib/supabase.js'
import { appStore } from '../stores/appStore.js'
import { isbn13, lookupKey, rankOwned } from '../lib/mediaMetadataFields.js'
import { openArchiveDb } from './local/db.ts'
import { activeArchiveId } from './local/activeArchive.ts'
import { archiveFiles } from './local/platformFiles.ts'

const pending = new Map()
const ownedSync = new Map()
const identifier = (kind,item) => kind==='book' && item.isbn ? 'book:isbn:'+item.isbn : item.ext_id
const endpoint = kind => kind==='book'?'book-lookup':'screen-lookup'
const queryKey = input => isbn13(input,true)||isbn13(input)||lookupKey(input)
const coverPath = id => 'covers/'+encodeURIComponent(id)+'.webp'
const checked = ({data,error}) => {if(error)throw new Error(error.message);return data}

async function getToken() {
  if (supabase) return checked(await supabase.auth.getSession())?.session?.access_token
  if (appStore.direct) return null
  const {client}=await archiveCloudSession()
  return checked(await client.auth.getSession())?.session?.access_token
}
async function request(kind,body,signal) {
  const token=await getToken().catch(()=>null)
  if(!token||!supabaseUrl) throw new Error('登录云端账号后可联网补全；可继续使用本地检索和手动填写。')
  const signalWithLimit=AbortSignal.timeout(body.action==='cover'?6500:3800)
  const response=await fetch(supabaseUrl.replace(/\/$/,'')+'/functions/v1/'+endpoint(kind),{
    method:'POST',headers:{Authorization:'Bearer '+token,apikey:import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal:signal?AbortSignal.any([signal,signalWithLimit]):signalWithLimit,
  })
  if(!response.ok) {
    const error=await response.json().catch(()=>null)
    throw new Error(error?.error||'检索暂不可用，请手动填写。')
  }
  return body.action==='cover'?response.blob():response.json()
}

async function cacheLookup(kind,key) {
  const db=await openArchiveDb()
  const prefix=kind==='book'?'book:%':'screen:%'
  return db.transaction(async tx=>{
    const rows=await tx.select(`SELECT ext_id,payload FROM meta_cache WHERE ext_id LIKE ?
      AND EXISTS (SELECT 1 FROM json_each(payload,'$.queries') WHERE value=?)
      ORDER BY (json_extract(payload,'$.item.source')='showapi') DESC,
        json_extract(payload,'$.item.completeness') DESC,cached_at DESC,ext_id LIMIT 5`,[prefix,key])
    for(const row of rows) await tx.execute('UPDATE meta_cache SET cached_at=? WHERE ext_id=?',[Date.now(),row.ext_id])
    return rows.map(row=>JSON.parse(row.payload).item)
  })
}
async function cacheCandidates(kind,items,key) {
  const db=await openArchiveDb()
  const expired=await db.transaction(async tx=>{
    for(const item of items){
      const id=identifier(kind,item)
      if(!id) continue
      const [saved]=await tx.select('SELECT payload FROM meta_cache WHERE ext_id=?',[id])
      const queries=[...new Set([key,item.isbn,...(item.aliases??[]),...(saved?JSON.parse(saved.payload).queries:[])].filter(Boolean))].slice(0,100)
      await tx.execute(`INSERT INTO meta_cache(ext_id,payload,cached_at) VALUES(?,?,?)
        ON CONFLICT(ext_id) DO UPDATE SET payload=excluded.payload,cached_at=excluded.cached_at`,
      [id,JSON.stringify({item,queries}),Date.now()])
    }
    const overflow=await tx.select('SELECT ext_id,cover_path FROM meta_cache ORDER BY cached_at DESC,ext_id LIMIT -1 OFFSET 200')
    for(const row of overflow) await tx.execute('DELETE FROM meta_cache WHERE ext_id=?',[row.ext_id])
    return overflow
  })
  if(expired.some(row=>row.cover_path)){
    const storage=await archiveFiles()
    await Promise.allSettled(expired.filter(row=>row.cover_path).map(row=>storage.remove(row.cover_path)))
  }
}

export async function lookupMetadata(kind,input,onProgress) {
  const key=queryKey(input)
  if(!key) return []
  const cached=await cacheLookup(kind,key).catch(()=>[])
  if(cached.length) return cached
  if(navigator.onLine===false) throw new Error('暂时离线，本机没有这个查询的缓存，可改用本地检索或手动填写。')
  const requestKey=kind+':'+key
  if(pending.has(requestKey)) return pending.get(requestKey)
  const query=isbn13(key)?key:input.trim()
  const task=request(kind,{query,progressive:kind==='book'}).then(async result=>{
    if(result.pending){
      onProgress?.((result.candidates??[]).slice(0,5))
      for(const delay of [500,700,950,1300,1800,2000]){
        await new Promise(resolve=>setTimeout(resolve,delay))
        result=await request(kind,{action:'lookup-cache',query})
        if(result.candidates?.length) break
      }
      if(!result.candidates?.length) throw new Error('图书源仍在处理，可稍后重试或手动填写。')
    }
    const items=(result.candidates??[]).slice(0,5)
    if(items.length) await cacheCandidates(kind,items,key).catch(()=>{})
    return items
  }).finally(()=>pending.delete(requestKey))
  pending.set(requestKey,task)
  return task
}

async function resizeArtwork(blob) {
  const image=await createImageBitmap(blob)
  try{
    const canvas=document.createElement('canvas')
    canvas.width=400
    canvas.height=600
    const scale=Math.max(canvas.width/image.width,canvas.height/image.height)
    const width=image.width*scale,height=image.height*scale
    canvas.getContext('2d').drawImage(image,(400-width)/2,(600-height)/2,width,height)
    const webp=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.83))
    if(!webp || webp.type!=='image/webp' || webp.size>500_000) throw new Error('封面转换失败。')
    return webp
  }finally{image.close()}
}

export async function metadataArtwork(kind,item,{signal}={}) {
  const id=identifier(kind,item)
  const key=kind==='book'?item.isbn:item.ext_id
  if(!id || !(kind==='book'?item.cover_source:item.poster_source)) return null
  const db=await openArchiveDb()
  const storage=await archiveFiles()
  const path=coverPath(id)
  const [saved]=await db.select('SELECT cover_path FROM meta_cache WHERE ext_id=?',[id])
  if (saved?.cover_path===path) {
    const existing=await storage.read(path)
    if(existing) return existing
  }
  const image=await resizeArtwork(await request(kind,{action:'cover',id:key},signal))
  await storage.write(path,image)
  await db.execute('UPDATE meta_cache SET cover_path=?,cached_at=? WHERE ext_id=?',[path,Date.now(),id])
  return image
}

export const submitMetadataSupplement = (kind,fields) => request(kind,{action:'supplement',fields})

const indexPath=(owner,kind)=>'lookup/'+owner+'/'+kind+'.json'

// This refresh is triggered by normal online navigation. The editor's local search
// reads the device copy and never starts any requests.
export function warmOwnedMetadata(kind) {
  const owner=cloudUser.value?.id
  if(!supabase||!owner||navigator.onLine===false||!['book','movie'].includes(kind)) return
  const key=owner+':'+kind
  const last=ownedSync.get(key)
  if(last && Date.now()-last<45_000) return
  ownedSync.set(key,Date.now())
  void (async()=>{
    const records=[]
    let after=null
    for(;;){
      let query=supabase.from('entries').select('id,kind,title,payload,category_id').eq('user_id',owner).eq('kind',kind).order('id').limit(200)
      if(after) query=query.gt('id',after)
      const rows=checked(await query)
      records.push(...rows.map(row=>{
        const {author,translator,publisher,subtitle,isbn,published_date,total_pages,binding,summary,original_title,
          film_year,director,actors,genres,country,film_minutes,seasons,episodes}=row.payload??{}
        return {...row,payload:{author,translator,publisher,subtitle,isbn,published_date,total_pages,binding,summary,original_title,
          film_year,director,actors,genres,country,film_minutes,seasons,episodes}}
      }))
      if(rows.length<200)break
      after=rows.at(-1).id
      if(owner!==cloudUser.value?.id)return
    }
    const categories=checked(await supabase.from('categories').select('id,name').eq('user_id',owner).eq('module',kind))
    const names=new Map(categories.map(row=>[row.id,row.name]))
    if(owner===cloudUser.value?.id) await (await archiveFiles()).write(indexPath(owner,kind),
      new Blob([JSON.stringify(records.map(row=>({...row,categoryName:names.get(row.category_id)})))],{type:'application/json'}))
  })().catch(()=>ownedSync.delete(key))
}

export async function searchOwnedMetadata(kind,filters,excludeId) {
  if(!['book','movie'].includes(kind))return []
  const profile=activeArchiveId.value
  let rows=[]
  if(profile){
    const table=kind==='book'?'book_record':'movie_record'
    const db=await openArchiveDb()
    const records=await db.select(`SELECT r.uuid AS id,r.data,c.name AS categoryName FROM ${table} r
      LEFT JOIN categories c ON c.id=json_extract(r.data,'$.category_id') AND c.profile_id=r.profile_id
      WHERE r.profile_id=? AND r.deleted_at IS NULL`,[profile])
    rows=records.map(row=>({...JSON.parse(row.data),id:row.id,categoryName:row.categoryName}))
  }else if(cloudUser.value?.id){
    const file=await (await archiveFiles()).read(indexPath(cloudUser.value.id,kind))
    rows=file?JSON.parse(await file.text()):[]
  }
  return rankOwned(kind,rows,filters,excludeId)
}

