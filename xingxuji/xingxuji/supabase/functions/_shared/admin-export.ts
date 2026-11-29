import { BlobReader, BlobWriter, TextReader, ZipWriter } from 'npm:@zip.js/zip.js@2.25.0'

const maxPackage = 48_000_000
const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'})
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const entryModules: Record<string,string> = {focus:'study_record',book:'book_record',exercise:'sport_record',movie:'movie_record',
  trip:'travel_record',habit:'habit',checkin:'habit_checkins',countdown:'events'}
const imageTypes: Record<string,string> = {book:'book',movie:'movie',trip:'trip',contacts:'contact',social_record:'social',essay_record:'essay',diary_entry:'diary',wishlist:'wish-cover',wishlist_logs:'wish-log'}

export async function makeAdminArchive(service, owner: string, tables) {
  const counts = Object.fromEntries([...Object.values(entryModules),'contacts','tasks','social_record','essay_record','diary_entry',
    'wishlist','wishlist_logs','profiles','conflict_backup'].map(name=>[name,0]))
  counts.profiles = 1
  const photos = []
  const written = new Set<string>()
  const writer = new BlobWriter('application/zip')
  const zip = new ZipWriter(writer,{useWebWorkers:false})
  const validPath = new RegExp(`^${owner}/(${uuid})/(${uuid})\\.webp$`)
  let total = 0
  try {
    for (const [name, rows] of Object.entries(tables) as [string, Record<string, any>[]][]) {
      if (name==='profiles') continue
      for (const row of rows) {
        const module = name==='entries' ? entryModules[row.kind] : name
        if (!module || !Object.hasOwn(counts,module)) continue
        counts[module]++
        const kind = imageTypes[name==='entries' ? row.kind : name]
        if (!kind) continue
        const images = name==='wishlist' ? [{path:row.cover_path}] : row.images ?? row.image_urls ?? []
        for (const image of images) {
          const path = image?.path
          const match = typeof path==='string' && path.match(validPath)
          if (!match || match[1]!==row.id || written.has(match[2])) continue
          let result = await service.storage.from('archive-thumbnails').download(owner+'/'+match[2]+'_thumb.webp')
          if (result.error && /not found|does not exist/i.test(result.error.message))
            result = await service.storage.from('record-thumbnails').download(path)
          if (result.error) throw Error('thumbnail unavailable')
          const blob = result.data
          const signature = new TextDecoder().decode(await blob.slice(0,12).arrayBuffer())
          if (!blob.size || blob.size>30_000 || !signature.startsWith('RIFF') || signature.slice(8)!=='WEBP') throw Error('invalid thumbnail')
          total += blob.size
          if (total>maxPackage) throw Error('package too large')
          const year = String(row.record_date ?? row.entry_date ?? row.created_at ?? date.format(new Date())).slice(0,4)
          const thumbnail = `photos/${/^\d{4}$/.test(year)?year:date.format(new Date()).slice(0,4)}/${match[2]}_thumb.webp`
          await zip.add(thumbnail,new BlobReader(blob),{level:0})
          photos.push({kind,ref_id:row.id,uuid:match[2],original:null,thumbnail})
          written.add(match[2])
        }
      }
    }
    const records = JSON.stringify({schema_version:1,tables,photo_manifest:photos})
    const bytes = new TextEncoder().encode(records)
    if (bytes.length>32*1024*1024 || total+bytes.length>maxPackage) throw Error('package too large')
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('')
    await zip.add('records.json',new TextReader(records))
    await zip.add('schema_version',new TextReader('1'))
    await zip.add('README.txt',new TextReader('星序集网页导出。请在本地版「设置 → 数据备份与恢复」导入此 ZIP。收录云端记录和缩略图。'))
    await zip.add('meta.json',new TextReader(JSON.stringify({schema_version:1,app_version:'1.0.7',created_at:new Date().toISOString(),
      device:'web',counts,photo_files:photos.length,db_bytes:bytes.length,checksum:hash})))
  } finally { await zip.close() }
  const blob = await writer.getData()
  if (blob.size>maxPackage) throw Error('package too large')
  return {blob,photoCount:photos.length}
}
