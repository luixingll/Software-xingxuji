const scalar = value => typeof value === 'string' ? value.trim() : Number.isFinite(value) ? String(value) : ''
export const lookupKey = value => scalar(value).normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim()
export const namesText = value => Array.isArray(value) ? value.map(scalar).filter(Boolean).join('、') : scalar(value)
export const splitNames = value => [...new Set(namesText(value).split(/[,，、;；]/u).map(s=>s.trim()).filter(Boolean))]

export function isbn13(value, fromLink=false) {
  const input=scalar(value)
  const raw=input.toUpperCase().replace(/[\s-]/gu,'')
  if (/^\d{9}[\dX]$/.test(raw) && [...raw].reduce((sum,d,i)=>sum+(d==='X'?10:+d)*(10-i),0)%11===0) {
    const base='978'+raw.slice(0,9)
    return base+(10-[...base].reduce((sum,d,i)=>sum+Number(d)*(i%2?3:1),0)%10)%10
  }
  const candidates=fromLink ? input.match(/(?<!\d)97[89]\d{10}(?!\d)/gu)??[] : [raw]
  return candidates.find(isbn=>/^97[89]\d{10}$/.test(isbn)&&[...isbn].reduce((sum,d,i)=>sum+Number(d)*(i%2?3:1),0)%10===0)??''
}

export const metadataMapping = {
  book:{title:'title',author:'author',translator:'translator',publisher:'publisher',subtitle:'metadata.subtitle',
    isbn:'metadata.isbn',published_date:'metadata.published_date',pages:'metadata.total_pages',
    binding:'metadata.binding',summary:'metadata.summary'},
  movie:{title:'title',original_title:'metadata.original_title',year:'metadata.film_year',director:'director',
    cast:'actors',genres:'metadata.genres',countries:'metadata.country',runtime:'metadata.film_minutes',
    seasons:'metadata.seasons',episodes:'metadata.episodes',summary:'metadata.summary'},
}

function fieldTarget(draft,path) {
  const [field,key]=path.split('.')
  return key?[draft[field],key]:[draft,field]
}

export function collectMetadata(kind,draft) {
  return Object.fromEntries(Object.entries(metadataMapping[kind]).map(([name,path])=>{
    const [target,key]=fieldTarget(draft,path)
    const value=target[key]
    return [name,['cast','genres','countries'].includes(name)?splitNames(value):value]
  }))
}

export function fillMetadata(kind,draft,candidate,protectedFields) {
  for (const [field,path] of Object.entries(metadataMapping[kind])) {
    if (protectedFields.has(field)) continue
    const value=candidate[field]
    const next=Array.isArray(value)?namesText(value):scalar(value)
    const clearMissingTranslator=kind==='book'&&field==='translator'&&candidate.source==='jisu'
    if (!next&&!clearMissingTranslator) continue
    const [target,key]=fieldTarget(draft,path)
    target[key]=key==='genres'?next.slice(0,120):next
  }
}
export function ownedMetadata(row) {
  const payload=row.payload??{}
  return row.kind==='book' ? {id:row.id,title:row.title,author:payload.author,translator:payload.translator,
    publisher:payload.publisher,subtitle:payload.subtitle,isbn:payload.isbn,published_date:payload.published_date,pages:payload.total_pages,
    binding:payload.binding,summary:payload.summary,genres:splitNames(payload.genres||row.categoryName),source:'本地档案'}
    : {id:row.id,title:row.title,original_title:payload.original_title,year:payload.film_year,director:payload.director,
      cast:splitNames(payload.actors),genres:splitNames(payload.genres||row.categoryName),countries:splitNames(payload.country),
      runtime:payload.film_minutes,seasons:payload.seasons,episodes:payload.episodes,summary:payload.summary,source:'本地档案'}
}
export function rankOwned(kind,records,filters,excludeId) {
  const {title,people,genre}=Object.fromEntries(Object.entries(filters).map(([key,value])=>[key,lookupKey(value)]))
  if(!title&&!people&&!genre) return []
  const score=(values,term,weight)=>{
    if(!term) return 0
    const normalized=values.map(lookupKey)
    return normalized.includes(term)?weight*3:normalized.some(value=>value.startsWith(term))?weight*2
      :normalized.some(value=>value.includes(term))?weight:-1
  }
  return records.filter(row=>row.id!==excludeId).flatMap(row=>{
    const item=ownedMetadata({...row,kind})
    const byTitle=score([item.title,item.subtitle,item.original_title,item.isbn],title,6)
    const byPeople=score([item.author,item.translator,item.director,...(item.cast??[])],people,4)
    const byGenre=score([row.categoryName,...item.genres],genre,2)
    return Math.min(byTitle,byPeople,byGenre)<0?[]:[{item,score:byTitle+byPeople+byGenre}]
  }).sort((a,b)=>b.score-a.score||String(a.item.title).localeCompare(String(b.item.title),'zh-CN')).slice(0,5).map(row=>row.item)
}

