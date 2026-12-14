import { apiError, cached, checked, completeness, coverAddress, env, freshness, jsonFetch, normalize,
  positive, serveMetadata, storeCandidates, strings, text } from '../_shared/media-core.js'

const table='screen_meta'
const shape = row => ({
  ext_id:text(row.ext_id,100), title:text(row.title,300), original_title:text(row.original_title,300),
  year:positive(row.year,2200), director:text(row.director),
  cast:strings(row.cast),genres:strings(row.genres),countries:strings(row.countries),
  runtime:positive(row.runtime,1440),seasons:positive(row.seasons,1000),episodes:positive(row.episodes,100000),
  summary:text(row.summary,6000),poster_source:coverAddress(row.poster_source),
})
const yearOf = date => text(date,10).slice(0,4)
const image = path => /^\/[\w.-]+\.(?:jpg|png|webp)$/i.test(path??'') ? 'https://image.tmdb.org/t/p/w780'+path:null

function tmdb(path, params, deadline) {
  const token=env('TMDB_READ_TOKEN')
  if(!token) throw apiError(503,'影视主数据源暂未配置。')
  const url=new URL('https://api.themoviedb.org/3'+path)
  url.search=new URLSearchParams(params).toString()
  return jsonFetch(url,deadline,{headers:{Authorization:'Bearer '+token}})
}
function bgm(path,deadline,body) {
  const token=env('BANGUMI_ACCESS_TOKEN')
  return jsonFetch('https://api.bgm.tv'+path,deadline,{
    method:body?'POST':'GET',
    body:body?JSON.stringify(body):undefined,
    headers:{'User-Agent':env('BANGUMI_USER_AGENT')||'Xingxuji/2.0 (metadata lookup)',
      'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
  })
}
const tmdbKind = row => row.media_type === 'tv'?'tmdb-tv':'tmdb'
function fromTmdb(row, basic=row) {
  const jobs=(row.credits?.crew??[]).filter(x=>x.job==='Director').map(x=>x.name)
  return shape({
    ext_id:'screen:'+tmdbKind(basic)+':'+row.id,title:row.title??row.name??basic.title??basic.name,
    original_title:row.original_title??row.original_name,year:yearOf(row.release_date??row.first_air_date),
    director:strings(jobs.length?jobs:row.created_by?.map(x=>x.name)).join('、'),
    cast:row.credits?.cast?.map(x=>x.name),genres:row.genres?.map(x=>x.name),
    countries:row.production_countries?.length?row.production_countries.map(x=>x.iso_3166_1):row.origin_country,
    runtime:row.runtime??row.episode_run_time?.[0],seasons:row.number_of_seasons,episodes:row.number_of_episodes,
    summary:row.overview,poster_source:image(row.poster_path??basic.poster_path),
  })
}
async function tmdbResults(query,deadline){
  const response=await tmdb('/search/multi',{query,language:'zh-CN',include_adult:'false'},deadline)
  const results=(response.results??[]).filter(r=>Number.isSafeInteger(r.id)&&!r.adult)
  const people=results.filter(r=>r.media_type==='person').slice(0,2)
  const direct=results.filter(r=>['movie','tv'].includes(r.media_type))
  const credits=await Promise.all((direct.length>=5?[]:people).map(async person=>{
    const record=await tmdb('/person/'+person.id+'/combined_credits',{language:'zh-CN'},deadline).catch(()=>null)
    return [...(record?.crew??[]).filter(x=>x.job==='Director'),...(record?.cast??[]),...(person.known_for??[])]
      .filter(row=>!row.adult&&['movie','tv'].includes(row.media_type)&&Number.isSafeInteger(row.id)).slice(0,5)
  }))
  const candidates=[...new Map([...direct.slice(0,5),...credits.flat(),...direct.slice(5)].map(row=>[tmdbKind(row)+row.id,row])).values()].slice(0,5)
  return Promise.all(candidates.map(async row=>{
    const detail=await tmdb('/'+row.media_type+'/'+row.id,{language:'zh-CN',append_to_response:'credits'},deadline-160).catch(()=>null)
    return fromTmdb(detail??row,row)
  }))
}
const infoText = value => typeof value==='string'?value:Array.isArray(value)?value.map(v=>v.v).join('、'):''
function fromBangumi(row, cast){
  const details=row.infobox??[]
  const facts = (...names) => details.filter(x=>names.includes(x.key)).map(x=>infoText(x.value)).filter(Boolean).join('、')
  return shape({
    ext_id:'screen:bgm:'+row.id,title:row.name_cn||row.name,original_title:row.name,year:yearOf(row.date),
    director:facts('导演','監督','导演/监督'),cast,
    genres:strings([...facts('类型','カテゴリ').split(/[、,，]/u),...((row.meta_tags??[]))]),
    countries:facts('国家','国家/地区','制片国家/地区').split(/[、,，]/u),
    runtime:(facts('片长','单集片长','播放时长').match(/\d+/u)??[])[0],
    seasons:(facts('季度','季数').match(/\d+/u)??[])[0],
    episodes:row.total_episodes||row.eps,summary:row.summary,poster_source:row.images?.large??row.images?.common,
  })
}
async function bangumiResults(query,deadline){
  const result=await bgm('/v0/search/subjects?limit=5',deadline,{keyword:query,sort:'match',filter:{type:[2,6],nsfw:false}})
  const rows=(result.data??[]).filter(row=>!row.nsfw&&Number.isSafeInteger(row.id))
  return Promise.all(rows.map(async row=>{
    const [detail,characters]=await Promise.all([
      bgm('/v0/subjects/'+row.id,deadline).catch(()=>row),
      bgm('/v0/subjects/'+row.id+'/characters',deadline).catch(()=>[]),
    ])
    return fromBangumi(detail,Array.isArray(characters)?characters.flatMap(x=>x.actors?.map(a=>a.name)??[]):[])
  }))
}
function mergeScreen(tmdbRows,bangumiRows,query){
  const merged=tmdbRows.filter(row=>row.title).map(row=>({fields:row,source:'tmdb'}))
  for(const secondary of bangumiRows.filter(row=>row.title)){
    const names=new Set([normalize(secondary.title),normalize(secondary.original_title)].filter(Boolean))
    const match=merged.find(({fields})=>(!fields.year||!secondary.year||fields.year===secondary.year) &&
      [normalize(fields.title),normalize(fields.original_title)].some(name=>name&&names.has(name)))
    if (!match) {merged.push({fields:secondary,source:'bgm'});continue}
    for(const [key,value] of Object.entries(secondary)) {
      const current=match.fields[key]
      if(Array.isArray(current)?!current.length:!current) match.fields[key]=value
    }
  }
  const exact = ({fields}) => [fields.title,fields.original_title].some(name=>normalize(name)===normalize(query))
  return merged.sort((a,b)=>Number(exact(b))-Number(exact(a))).slice(0,5)
}
async function lookupLink(query,deadline){
  const url=new URL(query)
  const movie=url.pathname.match(/^\/(movie|tv)\/(\d+)(?:-[^/]+)?\/?$/)
  const subject=url.pathname.match(/^\/subject\/(\d+)\/?$/)
  if(['themoviedb.org','www.themoviedb.org'].includes(url.hostname)&&movie){
    const [,media,id]=movie
    return [{fields:fromTmdb(await tmdb('/'+media+'/'+id,{language:'zh-CN',append_to_response:'credits'},deadline),{media_type:media}),source:'tmdb'}]
  }
  if(['bgm.tv','bangumi.tv','chii.in'].includes(url.hostname)&&subject){
    const entry=await bgm('/v0/subjects/'+subject[1],deadline)
    if([2,6].includes(entry.type)&&!entry.nsfw) return [{fields:fromBangumi(entry,[]),source:'bgm'}]
    return []
  }
  throw apiError(400,'请粘贴 TMDB 或 Bangumi 的条目链接，或直接输入片名。')
}
async function lookup(db,query,deadline){
  const alias=normalize(query)
  const existing=await cached(db,table,alias)
  if(existing.length) return existing
  let rows
  if(/^https?:/i.test(query)){
    rows=await lookupLink(query,deadline)
  }else{
    // A completed TMDB result can be shown while Bangumi is still resolving details.
    const secondary=bangumiResults(query,deadline).catch(()=>null)
    let primary
    let primaryError
    try { primary=await tmdbResults(query,deadline) }
    catch(error){ primaryError=error }
    let additions
    if(primary?.some(row=>row.title)){
      const first=primary[0]
      const needsDetails=first.ext_id.startsWith('screen:tmdb-tv:')||!first.director||!first.cast.length||!first.summary
      let timer
      try {
        additions=await Promise.race([secondary,new Promise(resolve=>{
          timer=setTimeout(()=>resolve(null),Math.max(0,Math.min(needsDetails?240:80,deadline-Date.now())))
        })])
      } finally { clearTimeout(timer) }
    } else additions=await secondary
    rows=mergeScreen(primary??[],additions??[],query)
    if(!rows.length && primaryError && !additions) throw primaryError
  }
  return storeCandidates(db,table,'ext_id',rows.map(({fields,source})=>({
    ...fields,source,origin:'external',aliases:[normalize(fields.title),normalize(fields.original_title)],
    completeness:completeness(fields),expires_at:freshness(),
  })),alias)
}
async function supplement(db,input) {
  const fields=shape({...input,ext_id:'screen:manual:'+crypto.randomUUID()})
  if(!fields.title) throw apiError(400,'请填写片名后再提交。')
  fields.poster_source=null
  checked(await db.from(table).insert({...fields,source:'manual',origin:'manual',completeness:completeness(fields),
    expires_at:freshness(365)}))
}
serveMetadata({table,key:'ext_id',artwork:'poster_source',lookup,supplement})
