import { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter } from '@zip.js/zip.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { recordColumns } from './columns.js'
import { supabase, user } from '../../lib/supabase.js'
import { exportBackup } from '../../lib/data.js'
import { parseBackup } from '../../lib/backup.js'
import { entryTables, modules } from '../types'
import { schemaVersion } from '../local/db'
import { photoBuckets, photoPathMatches, recordPhotoImages } from '../../lib/photoRecords.js'
import { downloadThumbnail, thumbnailBytes } from '../../lib/photoThumbnails.js'
import { invalidatePages } from '../../lib/pageCache.js'
import { invalidateReviews } from '../../lib/reviewCache.js'

function bundledPhotos(records, entries) {
  const sources = [
    ...records.filter(row => Object.hasOwn(photoBuckets,row.kind)).map(row=>[row.kind,row,recordPhotoImages(row)]),
    ...entries.diary_entry.map(row=>['diary',row,row.images]),
    ...entries.wishlist_logs.map(row=>['wish-log',row,row.image_urls]),
    ...entries.wishlist.map(row=>['wish-cover',row,[{path:row.cover_path}]]),
    ...entries.contacts.map(row=>['contact',row,row.images]),
  ]
  return sources.flatMap(([kind,row,photos]) => (photos ?? []).filter(photo => photoPathMatches(photo.path,user.value?.id,row.id))
    .map(photo=>({ kind, ref_id:row.id, path:photo.path, year:String(row.record_date ?? row.entry_date ?? row.created_at).slice(0,4) })))
}

async function readTable(table) {
  const result = []
  for (let offset = 0;; offset += 500) {
    const { data, error } = await supabase.from(table).select(recordColumns[table]).order('id').range(offset, offset + 499)
    if (error) throw new Error(error.message)
    result.push(...data)
    if (data.length < 500) return result
  }
}

export async function exportWebArchive() {
  const source = await exportBackup()
  const tables = ['diary_entry','wishlist','wishlist_logs','contacts']
  const [profile, ...extras] = await Promise.all(['profiles', ...tables].map(readTable))
  const withoutOwner = ({ user_id: _, ...row }) => row
  const entries = { ...source, profile: profile[0] ? withoutOwner(profile[0]) : undefined,
    ...Object.fromEntries(tables.map((table, i) => [table, extras[i].map(withoutOwner)])) }
  const normalized = parseBackup(source)
  const counts = Object.fromEntries(modules.map(table => [table, 0]))
  counts.profiles = 1
  for (const item of normalized) counts[entryTables[item.kind]]++
  for (const table of tables) counts[table] = entries[table].length
  const writer = new BlobWriter('application/zip')
  const zip = new ZipWriter(writer, { useWebWorkers: false })
  const photos = []
  const written = new Set()
  for (const item of bundledPhotos(normalized,entries)) {
    const uuid = item.path.split('/').at(-1).slice(0,-5)
    if (written.has(uuid)) continue
    const result = await downloadThumbnail(supabase,user.value.id,item.path)
    if (result.error) throw new Error('有照片无法导出，请检查网络后重试。')
    await thumbnailBytes(result.data)
    const root = `photos/${/^\d{4}$/.test(item.year)?item.year:new Date().getFullYear()}/${uuid}`
    const thumbnail = root+'_thumb.webp'
    await zip.add(thumbnail,new BlobReader(result.data),{level:0})
    photos.push({kind:item.kind,ref_id:item.ref_id,uuid,original:null,thumbnail})
    written.add(uuid)
  }
  const text = JSON.stringify({...entries,photo_manifest:photos})
  const bytes = new TextEncoder().encode(text)
  await zip.add('records.json', new TextReader(text))
  await zip.add('schema_version', new TextReader(String(schemaVersion)))
  await zip.add('README.txt', new TextReader('星序集网页数据迁移包。包含记录及托管照片缩略图，可导入本地档案。'))
  await zip.add('meta.json', new TextReader(JSON.stringify({
    schema_version: schemaVersion, app_version: import.meta.env.VITE_APP_VERSION || '1.0.0',
    created_at: new Date().toISOString(), device: 'web', counts, photo_files: photos.length, db_bytes: bytes.length,
    checksum: bytesToHex(sha256(bytes)),
  })))
  await zip.close()
  return writer.getData()
}

export async function listWebBackups() {
  const { data, error } = await supabase.from('web_backups').select('path,kind,created_at,bytes').order('created_at',{ascending:false}).limit(10)
  if (error) throw error
  return data
}

export async function prepareWebZip(file) {
  const zip = new ZipReader(new BlobReader(file), { useWebWorkers:false })
  try {
    const entries = await zip.getEntries()
    const requireEntry = (name,limit) => {
      const matches = entries.filter(entry => entry.filename === name && !entry.directory && !entry.encrypted)
      if (matches.length !== 1 || matches[0].uncompressedSize > limit) throw new Error('文件不是有效的星序集备份 ZIP。')
      return matches[0]
    }
    requireEntry('README.txt',128*1024)
    const version = await requireEntry('schema_version',32).getData(new TextWriter(),{checkSignature:true,useWebWorkers:false})
    if (version.trim() !== String(schemaVersion)) throw new Error('版本不同，需先升级。')
    const text = await requireEntry('records.json',32*1024*1024).getData(new TextWriter(),{checkSignature:true,useWebWorkers:false})
    if (new TextEncoder().encode(text).length > 32*1024*1024) throw new Error('备份数据超过 32 MB。')
    const manifest = entries.find(entry=>entry.filename==='meta.json')
    if (manifest) {
      const meta = JSON.parse(await requireEntry('meta.json',256*1024).getData(new TextWriter(),{checkSignature:true,useWebWorkers:false}))
      if (meta.schema_version !== schemaVersion) throw new Error('版本不同，需先升级。')
      if (meta.checksum !== bytesToHex(sha256(new TextEncoder().encode(text)))) throw new Error('备份校验失败。')
    }
    const data = JSON.parse(text)
    const owner = user.value?.id
    if (!owner) throw new Error('请先登录。')
    const cleanImages = images => Array.isArray(images) ? images.filter(image => image && (!image.path || photoPathMatches(image.path,owner))) : []
    const clean = ({user_id:_,...row}) => ({
      ...row,
      ...(Object.hasOwn(row,'images') ? {images:cleanImages(row.images)} : {}),
      ...(Object.hasOwn(row,'image_urls') ? {image_urls:cleanImages(row.image_urls)} : {}),
      ...(row.cover_path && !photoPathMatches(row.cover_path,owner) ? {cover_path:null,cover_url:null} : {}),
    })
    const tables = { entries:[],tasks:[],social_record:[],essay_record:[],profiles:[],contacts:(data.contacts ?? []).map(clean),
      diary_entry:(data.diary_entry ?? []).map(clean),wishlist:(data.wishlist ?? []).map(clean),
      wishlist_logs:(data.wishlist_logs ?? []).map(clean) }
    for (const item of parseBackup(data)) {
      const row = clean(item)
      if (row.kind==='task') {
        const {kind:_,status, ...fields}=row
        tables.tasks.push({...fields,status:status==='completed'?'done':status})
      } else if (row.kind==='social') tables.social_record.push(row)
      else if (row.kind==='essay') tables.essay_record.push(row)
      else tables.entries.push(row)
    }
    return { schema_version:schemaVersion,tables }
  } finally { await zip.close() }
}

export async function applyWebBackup(action, data) {
  const { data: result, error } = await supabase.functions.invoke('web-backups',{body:{action,...data}})
  if (error) {
    const detail = await error.context?.json?.().catch(() => null)
    throw new Error(detail?.message || '无法恢复备份，请检查网络和备份服务配置。')
  }
  invalidatePages()
  invalidateReviews()
  window.dispatchEvent(new CustomEvent('xingxuji:entries'))
  return result.restored
}
