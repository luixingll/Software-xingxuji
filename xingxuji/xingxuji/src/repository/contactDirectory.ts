import {categoryField} from '../lib/categories.js'
import { supabase } from '../lib/supabase.js'
import { dateFields } from '../utils/chinadate.js'
import { normalizePhotoImages } from '../lib/photoRecords.js'
import { activeArchiveId, archiveChanged, assertArchive, notifyMutation, reloadLocalArchive, runLocalWrite, writeState, writeStored } from './local/index'
import { openArchiveDb } from './local/db'
import { stamp, toEntity, toStored } from './local/model'
import { reconcilePhotoTrash } from './local/photoFiles'
import { recordColumns } from './cloud/columns.js'
import { type StoredRow, uuidPattern } from './types'

export const contactRelations = { friend:'朋友', classmate:'同学', family:'家人', colleague:'同事', teacher:'师长', other:'其他' }
export const contactPageSize = 20
const entity = row => ({ ...row, kind:'contact' })
const check = ({data,error}) => {
  if (error) throw new Error(error.message)
  return data
}
const textField = (value, length) => String(value ?? '').trim().slice(0, length)

export async function listContacts({ search='', relation='', archived=false, page=1,categoryId=null,dateFrom=null,dateTo=null } = {}) {
  const profile = activeArchiveId.value
  const term = search.trim()
  if (!profile) {
    const result = check(await supabase.rpc('directory_contacts_filtered',{p_category_id:categoryId,p_from:dateFrom,p_to:dateTo,
      p_query:term, p_relation:relation || null, p_archived:archived, p_page:page,
    }))
    return { total:result.total, rows:result.rows.map(entity) }
  }
  const db = await openArchiveDb()
  const where = `profile_id=? AND deleted_at IS NULL AND is_archived=? AND substr(created_at,1,10) BETWEEN ? AND ? AND (? IS NULL OR json_extract(data,'$.category_id')=?)
    AND (?='' OR coalesce(relation,json_extract(data,'$.relation'),'friend')=?)
    AND (?='' OR instr(lower(name),lower(?))>0 OR instr(lower(coalesce(nickname,json_extract(data,'$.nickname'),'')),lower(?))>0
      OR EXISTS (SELECT 1 FROM json_each(data,'$.tags') WHERE instr(lower(value),lower(?))>0))`
  const params = [profile,+archived,dateFrom||'0001-01-01',dateTo||'9999-12-31',categoryId,categoryId,relation,relation,term,term,term,term]
  const [[total], rows] = await Promise.all([
    db.select<{total:number}>(`SELECT count(*) AS total FROM contacts WHERE ${where}`,params),
    db.select<StoredRow>(`SELECT * FROM contacts WHERE ${where} ORDER BY name,uuid LIMIT ? OFFSET ?`,
      [...params,contactPageSize,(page-1)*contactPageSize]),
  ])
  return { total:total.total, rows:rows.map(row=>toEntity('contacts',row)) }
}

export async function readContact(id: string) {
  if (!uuidPattern.test(id)) return null
  const profile = activeArchiveId.value
  if (!profile) {
    const row = check(await supabase.from('contacts').select(recordColumns.contacts).eq('id',id).maybeSingle())
    return row ? entity(row) : null
  }
  const [row] = await (await openArchiveDb()).select<StoredRow>(
    'SELECT * FROM contacts WHERE profile_id=? AND uuid=? AND deleted_at IS NULL',[profile,id])
  return row ? toEntity('contacts',row) : null
}

export async function saveContact(input, expected?: string) {
  const id = input.id || crypto.randomUUID()
  if (!uuidPattern.test(id)) throw new Error('好友标识无效。')
  const name = textField(input.name,40)
  if (!name) throw new Error('请填写姓名。')
  const birthdayCalendar = dateFields(input.birthday,input.birthday_calendar,'yearly')
  const birthdaySync = Boolean(birthdayCalendar && input.birthday_sync)
  const images = normalizePhotoImages(input.images)
  if (images.length > 1) throw new Error('好友头像只能上传一张。')
  const changes = { ...categoryField(input),id,name,nickname:textField(input.nickname,40),
    relation:Object.hasOwn(contactRelations,input.relation)? input.relation : 'friend',
    phone:textField(input.phone,80),address:textField(input.address,200),note:textField(input.note,3000),
    tags:[...new Set((input.tags ?? []).map(tag=>textField(tag,40)).filter(Boolean))].slice(0,30),
    birthday:birthdayCalendar?.solar_date ?? null,birthday_calendar:birthdayCalendar,birthday_sync:birthdaySync,
    images,is_archived:Boolean(input.is_archived) }
  const profile = activeArchiveId.value
  if (!profile) {
    const saved = check(await supabase.rpc('save_directory_contact',{ p_row:changes,p_expected:expected ?? null }))
    archiveChanged()
    return entity(saved)
  }
  return runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    const result = await db.transaction(async tx => {
      const [old] = await tx.select<StoredRow>('SELECT * FROM contacts WHERE profile_id=? AND uuid=?',[profile,id])
      if (old?.deleted_at || expected && old?.updated_at !== expected) throw new Error('好友资料已在别处更新，请重新打开。')
      const state = await writeState(tx,profile)
      const previous = old && toEntity('contacts',old)
      const eventId = previous?.birthday_event_id || (birthdaySync ? crypto.randomUUID() : null)
      const [event] = eventId ? await tx.select<StoredRow>(
        'SELECT * FROM events WHERE profile_id=? AND uuid=?',[profile,eventId]) : []
      const saved = toStored('contacts',profile,id,{...changes,local_details:input.local_details ?? previous?.local_details,
        birthday_event_id:eventId},state,old)
      await writeStored(tx,'contacts',saved)
      if (eventId) {
        const prior = event && toEntity('events',event)
        if (birthdaySync) {
          const next = { ...prior, title:`${name}生日`,mode:'countdown',type:'birthday',repeat_type:'yearly',
            record_date:changes.birthday,end_date:changes.birthday,is_archived:false,
            payload:{ ...prior?.payload, calendar_date:birthdayCalendar,contact_id:id } }
          await writeStored(tx,'events',toStored('events',profile,eventId,next,state,event))
        } else if (event && !event.deleted_at && !event.is_archived) {
          await writeStored(tx,'events',toStored('events',profile,eventId,{ ...prior,is_archived:true },state,event))
        }
      }
      return toEntity('contacts',saved)
    })
    await reloadLocalArchive(profile)
    archiveChanged()
    notifyMutation()
    return result
  })
}

export async function deleteContact(id: string) {
  if (!uuidPattern.test(id)) throw new Error('好友标识无效。')
  const profile = activeArchiveId.value
  if (!profile) {
    check(await supabase.from('contacts').delete().eq('id',id).select('id').single())
    archiveChanged()
    return
  }
  await runLocalWrite(async () => {
    assertArchive(profile)
    const db = await openArchiveDb()
    await db.transaction(async tx => {
      const [old] = await tx.select<StoredRow>('SELECT * FROM contacts WHERE profile_id=? AND uuid=? AND deleted_at IS NULL',[profile,id])
      if (!old) throw new Error('好友已经删除。')
      const state = await writeState(tx,profile)
      const next = stamp(old.updated_at)
      const records = await tx.select<StoredRow>(`SELECT * FROM social_record
        WHERE profile_id=? AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM json_each(data,'$.contact_ids') WHERE value=?)`,[profile,id])
      for (const row of records) {
        const prior = toEntity('social_record',row)
        await writeStored(tx,'social_record',toStored('social_record',profile,row.uuid,
          { ...prior,contact_ids:prior.contact_ids.filter(value=>value!==id) },state,row))
      }
      await tx.execute('UPDATE contacts SET deleted_at=?,updated_at=?,sync_state=? WHERE profile_id=? AND uuid=?',[next,next,state,profile,id])
    })
    await reloadLocalArchive(profile)
    archiveChanged()
    notifyMutation()
  })
  await reconcilePhotoTrash(profile)
}
