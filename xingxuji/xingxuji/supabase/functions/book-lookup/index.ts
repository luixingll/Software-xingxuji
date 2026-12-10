import { apiError, cached, checked, completeness, coverAddress, env, freshness, isbnFrom, jsonFetch,
  normalize, openLibraryCover, positive, serveMetadata, storeCandidates, text } from '../_shared/media-core.js'

const table='book_meta'
const isbnOf = row => isbnFrom(row.isbn) || isbnFrom(row.isbn10)
const shape = row => ({
  isbn:isbnOf(row),title:text(row.title,300),subtitle:text(row.subtitle),author:text(row.author),
  translator:text(row.translator),publisher:text(row.publisher),published_date:text(row.published_date,40),
  pages:positive(row.pages,100000),binding:text(row.binding,60),summary:text(row.summary,6000),
  cover_source:coverAddress(row.cover_source),
})
function showBook(row,isbn) {
  const credit=text(row.author,300)
  const translator=text(row.translator,160)||text(credit.match(/(?:[;；]|\s{2,})\s*([^;；]+?)\s*(?:译著|译)\s*$/u)?.[1],160)
    || text(text(row.ciptxt,1500).match(/(?:[;；])\s*([^;；]+?)\s*(?:译著|译)[.。\s]/u)?.[1],160)
  return shape({isbn,title:row.title,subtitle:row.subtitle,author:credit.split(/[;；]/u)[0].replace(/\s*著$/u,''),
    translator,publisher:row.publisher,published_date:row.pubdate,pages:row.page,binding:row.binding,
    summary:row.gist,cover_source:row.img})
}
function addMissing(primary,extra={}) {
  return Object.fromEntries(Object.entries(primary).map(([key,value])=>[key,value||extra[key]||null]))
}
async function discover(query, deadline) {
  const url=new URL('https://openlibrary.org/search.json')
  url.search=new URLSearchParams({q:query,limit:'8',fields:'title,subtitle,author_name,publisher,first_publish_year,number_of_pages_median,isbn'}).toString()
  const data=await jsonFetch(url,deadline)
  return (data.docs??[]).flatMap(item=>{
    const isbn=(item.isbn??[]).map(isbnFrom).find(Boolean)
    return isbn?[shape({isbn,title:item.title,subtitle:item.subtitle,author:item.author_name?.join('、'),publisher:item.publisher?.[0],
      published_date:String(item.first_publish_year??''),pages:item.number_of_pages_median,cover_source:openLibraryCover(isbn)})]:[]
  })
}

async function discoverIsbn(isbn,deadline) {
  const key='ISBN:'+isbn
  const url=new URL('https://openlibrary.org/api/books')
  url.search=new URLSearchParams({bibkeys:key,jscmd:'data',format:'json'}).toString()
  const result=(await jsonFetch(url,deadline))[key]
  return result?.title?shape({isbn,title:result.title,subtitle:result.subtitle,author:result.authors?.map(x=>x.name).join('、'),
    publisher:result.publishers?.[0]?.name,published_date:result.publish_date,pages:result.number_of_pages,
    cover_source:result.cover?openLibraryCover(isbn):null}):null
}

async function paidBook(db,isbn,deadline){
  const cache=checked(await db.from(table).select('*').eq('isbn',isbn).eq('source','showapi')
    .gt('expires_at',new Date().toISOString()).maybeSingle())
  if(cache) return cache
  const appKey=env('SHOWAPI_BOOK_APP_KEY')
  const cap=Number(env('SHOWAPI_BOOK_MONTHLY_LIMIT'))
  if(!appKey || !Number.isSafeInteger(cap) || cap<1) throw apiError(429,'图书检索暂未开放额度，请手动填写。')
  if(deadline-Date.now()<160) throw apiError(504,'检索超时，可以用 ISBN 再查一次。')
  const reservation=checked(await db.rpc('reserve_book_lookup',{p_isbn:isbn,p_monthly_limit:cap,
    p_unit_cost:Number(env('SHOWAPI_BOOK_UNIT_COST_CNY')||'0.012')}))
  if (reservation.status==='quota') throw apiError(429,'检索额度已用完，请手动填写。')
  if(reservation.status==='busy') throw apiError(409,'同一 ISBN 正在检索，请稍后重试。')
  if(reservation.status!=='reserved') return checked(await db.from(table).select('*').eq('isbn',isbn).neq('origin','manual').maybeSingle())
  let status='unknown',reference=null,billedUnits=null
  const unitCost=Number(env('SHOWAPI_BOOK_UNIT_COST_CNY')||'0.012')
  try {
    const url=new URL('https://route.showapi.com/2218-1')
    url.searchParams.set('appKey',appKey)
    url.searchParams.set('isbn',isbn)
    const result=await jsonFetch(url,deadline,{method:'POST'})
    const units=result.showapi_fee_num
    if(typeof units==='number'&&Number.isSafeInteger(units)&&units>=0&&units<=100) {
      billedUnits=units
      status=units?'charged':'free'
    }
    reference=text(result.showapi_res_id,100)||null
    const body=result.showapi_res_body??{}
    const errorMessage=text(result.showapi_res_error,180)+' '+text(body.remark,180)
    if(/余额|额度|次数不足|欠费|quota/i.test(errorMessage)) {status='quota';throw apiError(429,'图书检索额度已用完，请手动填写。')}
    if(Number(result.showapi_res_code)!==0) throw apiError(503,'专业图书源暂时不可用。')
    const candidates=(body.datas??[]).map(row=>showBook(row,isbn)).filter(row=>row.title&&row.isbn===isbn)
    const best=candidates.sort((a,b)=>completeness(b)-completeness(a))[0]
    if(!best)return null
    const [stored]=await storeCandidates(db,table,'isbn',[{...best,aliases:[isbn,normalize(best.title),normalize(best.author)],
      source:'showapi',origin:'external',completeness:completeness(best),expires_at:freshness()}],isbn)
    return stored
  } finally {
    checked(await db.from('lookup_ledger').update({status,provider_ref:reference,billed_units:billedUnits,completed_at:new Date().toISOString(),
      ...(billedUnits!==null?{estimated_cost_cny:billedUnits*unitCost}:{})}).eq('id',reservation.id))
  }
}
async function lookup(db,query,deadline,preview) {
  const isbn=isbnFrom(query), alias=isbn||normalize(query)
  if(!isbn){
    const existing=await cached(db,table,alias)
    if(existing.length) return existing
  }
  if(!isbn && /^https?:/i.test(query)) throw apiError(400,'请粘贴含 ISBN 的商品链接，或直接输入书名。')
  const discoveries=isbn?[]:await discover(query,deadline)
  if(discoveries.length) preview?.(discoveries)
  const target=isbn||discoveries[0]?.isbn
  if(!target) return []
  const primary=await paidBook(db,target,deadline)
  // The ISBN row and its canonical aliases are already persisted by paidBook.
  if(isbn && primary?.source==='showapi' && primary.cover_source && primary.summary && primary.pages) return [primary]
  let extra=discoveries.find(row=>row.isbn===target)
  if(!extra && (!primary || !primary.cover_source || !primary.summary || !primary.pages) && deadline-Date.now()>100){
    extra=await discoverIsbn(target,Math.min(deadline,Date.now()+1100)).catch(()=>null)
  }
  const alternatives=discoveries.filter(row=>row.isbn!==target).slice(0,4)
  const cachedEditions=primary&&alternatives.length
    ? checked(await db.from(table).select('*').in('isbn',alternatives.map(row=>row.isbn))
      .eq('source','showapi').gt('expires_at',new Date().toISOString()))
    : []
  const available=primary
    ? [{fields:addMissing(shape(primary),extra),source:primary.source??'showapi'},
      ...cachedEditions.map(row=>({fields:addMissing(shape(row),alternatives.find(item=>item.isbn===row.isbn)),source:'showapi'}))]
    : [extra,...alternatives].filter(Boolean).map(fields=>({fields,source:'openlibrary'}))
  const candidates=[...new Map(available.map(candidate=>[candidate.fields.isbn,candidate])).values()].slice(0,5)
  return storeCandidates(db,table,'isbn',candidates.map(({fields,source})=>({
    ...fields,aliases:[fields.isbn,normalize(fields.title),normalize(fields.author)],source,origin:'external',
    completeness:completeness(fields),expires_at:freshness(source==='showapi'?30:2),
  })),alias)
}
async function supplement(db,input) {
  const fields=shape({...input,isbn:isbnFrom(input?.isbn)})
  if(!fields.isbn || !fields.title) throw apiError(400,'提交图书补录需要有效 ISBN 和书名。')
  fields.cover_source=null
  checked(await db.from(table).upsert({...fields,source:'manual',origin:'manual',completeness:completeness(fields),
    expires_at:freshness(365)},{onConflict:'isbn',ignoreDuplicates:true}))
}
declare const EdgeRuntime: { waitUntil(task: Promise<void>): void }

async function lookupWithBackground(db,query,deadline,progressive) {
  if(typeof EdgeRuntime==='undefined') return lookup(db,query,deadline)

  // Keep reading the provider receipt after the interactive response leaves.
  // The database reservation prevents another request from billing this ISBN.
  let preview=[]
  const task=lookup(db,query,Date.now()+10_000,candidates=>{preview=candidates})
  EdgeRuntime.waitUntil(task.then(()=>{},()=>{}))
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    let previewTimer
    const isbn=progressive?isbnFrom(query):''
    if(isbn) previewTimer=setTimeout(()=>{
      void discoverIsbn(isbn,deadline-330).then(row=>{
        if(row) preview=[row]
      },()=>{})
    },450)
    const interactiveLimit=new Promise<{candidates:unknown[],pending:boolean}>((resolve,reject)=>{
      const wait=progressive?deadline-300:deadline
      timer=setTimeout(()=>{
        if(progressive) resolve({candidates:preview,pending:true})
        else reject(apiError(409,'图书源仍在查询，请稍后再试。'))
      },Math.max(0,wait-Date.now()))
    })
    try { return await Promise.race([task,interactiveLimit]) }
    finally { clearTimeout(previewTimer) }
  } finally {
    clearTimeout(timer)
  }
}

serveMetadata({table,key:'isbn',artwork:'cover_source',lookup:lookupWithBackground,supplement})
