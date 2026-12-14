import { createClient } from 'npm:@supabase/supabase-js@2.99.2'

export const env = name => Deno.env.get(name) ?? ''
const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store'}
export const text = (value,max=200) => typeof value==='string' ? value.trim().slice(0,max) : ''
export const normalize = value => text(value,180).normalize('NFKC').toLowerCase().replace(/\s+/gu,' ')
export const strings = values => [...new Set((Array.isArray(values)?values:[]).map(v=>text(v,80)).filter(Boolean))].slice(0,30)
export const positive = (value,max) => Number.isInteger(+value) && +value>0 && +value<=max ? +value : null
export const validIsbn = value => /^97[89]\d{10}$/.test(value) && [...value].reduce((sum,d,i)=>sum+Number(d)*(i%2?3:1),0)%10===0
export function isbnFrom(value) {
  const raw=text(value,180)
  const value13 = candidate => {
    const digits=candidate.toUpperCase().replace(/[\s\-]/gu,'')
    if (validIsbn(digits)) return digits
    if (!/^\d{9}[\dX]$/.test(digits) || [...digits].reduce((sum,d,i)=>sum+(d==='X'?10:+d)*(10-i),0)%11) return ''
    const base='978'+digits.slice(0,9)
    return base+(10-[...base].reduce((sum,d,i)=>sum+Number(d)*(i%2?3:1),0)%10)%10
  }
  return value13(raw) || (raw.startsWith('https://') ? (raw.match(/(?:^|[^\d])97[89]\d{10}(?!\d)/g) ?? []).map(v=>v.replace(/^\D/, '')).find(validIsbn) ?? '' : '')
}
export const checked = ({data,error}) => {
  if(error) throw new Error('元数据暂时不可读取。')
  return data
}
export function apiError(status,message) { return Object.assign(new Error(message),{ status }) }
export async function jsonFetch(url, deadline, init={}) {
  const remaining = deadline-Date.now()
  if (remaining<40) throw apiError(504,'检索超时，可以先手动填写。')
  const response = await fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(remaining)})
  if (!response.ok) throw apiError(response.status===429?429:503,response.status===429?'检索额度已用完，请手动填写。':'数据源暂时不可用。')
  return response.json()
}
const imageHosts = new Set(['image.tmdb.org','lain.bgm.tv'])
export function coverAddress(value) {
  try {
    const url=new URL(text(value,1500).split(/[，\s]/u)[0])
    if (url.protocol==='https:' && !url.port && !url.username && !url.password && imageHosts.has(url.hostname)) return url.href
  } catch {}
  return null
}
async function fetchImage(url) {
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(4500)})
  const type=response.headers.get('Content-Type')?.split(';')[0]
  if (!response.ok || !response.body || !['image/jpeg','image/png','image/webp'].includes(type)
      || Number(response.headers.get('Content-Length'))>4_000_000) throw apiError(404,'封面暂时无法下载。')
  const reader=response.body.getReader()
  const chunks=[]
  let size=0
  try {
    for (;;) {
      const {done,value}=await reader.read()
      if(done) break
      size+=value.byteLength
      if(size>4_000_000) {await reader.cancel();throw apiError(413,'封面文件过大。')}
      chunks.push(value)
    }
  } finally {reader.releaseLock()}
  return new Response(new Blob(chunks,{type}),{headers:{...headers,'Content-Type':type}})
}

export function serveMetadata({table,key,artwork,lookup,supplement,lookupCache=null,getArtwork=null,lookupTitle=null}) {
  const db=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false}})
  Deno.serve(async request=>{
    const started=Date.now()
    if (request.method==='OPTIONS') return new Response(null,{
      headers:lookupTitle?{...headers,'Access-Control-Max-Age':'600'}:headers,
    })
    if (request.method!=='POST') return Response.json({error:'请求方式无效。'},{status:405,headers})
    try{
      const jwt=request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1]
      const account=jwt ? await db.auth.getUser(jwt) : null
      if (account?.error || !account?.data?.user) throw apiError(401,'登录后可联网检索。')
      if(Number(request.headers.get('Content-Length'))>16_000) throw apiError(413,'请求内容过长。')
      const body=await request.text()
      if(body.length>16_000) throw apiError(413,'请求内容过长。')
      const args=JSON.parse(body)
      if (args.action==='cover') {
        const id=text(args.id,100)
        const url=getArtwork ? await getArtwork(db,id) : coverAddress(
          checked(await db.from(table).select(artwork).eq(key,id).neq('origin','manual').maybeSingle())?.[artwork])
        if(!url) throw apiError(404,'暂无可下载的封面。')
        return await fetchImage(url)
      }
      if(args.action==='supplement' && supplement){
        await supplement(db,args.fields)
        return Response.json({submitted:true},{headers})
      }
      const query=text(args.query,160)
      if (!query) throw apiError(400,'请输入检索内容。')
      if(args.action==='lookup-cache' && key==='isbn'){
        if(lookupCache) return Response.json(await lookupCache(db,query),{headers})
        const alias=isbnFrom(query)||normalize(query)
        const candidates=await cached(db,table,alias)
        return Response.json({candidates},{headers})
      }
      const titleSearch=lookupTitle&&args.action==='title-search'
      if(lookupCache&&args.action&&!titleSearch) throw apiError(400,'操作无效。')
      const result=titleSearch?await lookupTitle(db,query,started+5100):await lookup(db,query,started+1450,args.progressive===true)
      const {candidates,pending}=Array.isArray(result)?{candidates:result,pending:false}:result
      return Response.json({candidates:candidates.slice(0,5),...(pending?{pending:true}:{})},{headers})
    }catch(error){
      const status=error.status ?? (error.name==='TimeoutError'?504:503)
      return Response.json({error:error.status?error.message:status===504?'检索超时，可以先手动填写。':'暂时无法检索，可以先手动填写。'},{status,headers})
    }
  })
}

export async function cached(db,table,query) {
  return checked(await db.from(table).select('*').contains('aliases',[query])
    .neq('origin','manual').gt('expires_at',new Date().toISOString()).order('completeness',{ascending:false}).limit(5))
}
export function freshness(days=30) { return new Date(Date.now()+days*86_400_000).toISOString() }
export const completeness = fields => Object.values(fields).filter(value=>Array.isArray(value)?value.length:Boolean(value)).length

export async function storeCandidates(db,table,key,rows,alias) {
  if(!rows.length) return []
  const before=checked(await db.from(table).select('*').in(key,rows.map(row=>row[key])))
  const merged=rows.map(row=>{
    const previous=before.find(current=>current[key]===row[key])
    const aliases=[...new Set([alias,...(row.aliases??[]),...(previous?.aliases??[])].filter(Boolean))].slice(0,80)
    return {...row,aliases,hit_count:Number(previous?.hit_count??0)+1}
  })
  checked(await db.from(table).upsert(merged,{onConflict:key}))
  return merged
}

