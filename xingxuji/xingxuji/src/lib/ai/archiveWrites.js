import { saveDiaryDay, saveEntry, saveSocialRecord, saveTask, listEntries } from '../../repository/index.ts'
import { listContacts } from '../../repository/contactDirectory.ts'
import { dateFields } from '../../utils/chinadate.js'
import { localDate, minutesToSeconds } from '../dates.js'
import { cleanExpenses, travelExpenseTypes } from '../wanxiang.js'
import { matchArchiveContact, matchArchiveHabit } from './archiveValidation.js'

const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const text = value => typeof value==='string'?value.trim():''
const notes = (...values) => values.map(text).filter(Boolean).join('\n')
const date = (value, message) => {
  const fields = dateFields(value)
  if (!value || fields?.solar_date !== value) throw new Error(message)
  return fields
}
const title = value => {
  const normalized = text(value)
  if (!normalized || [...normalized].length>160) throw new Error('请填写有效的标题，最多 160 字。')
  return normalized
}
const sportTypes = { run:'跑步',ride:'骑行',swim:'游泳',gym:'健身',other:'运动' }
const expenseTypes = { hotel:'hotel',food:'food',ticket:'ticket',shopping:'shopping' }

async function activeHabits() {
  const options = {kind:'habit', archived:false}
  const first = await listEntries({ ...options,page:1 })
  const result = [...first.rows]
  for (let page = 2; result.length < first.total; page++) {
    const more = await listEntries({...options,page})
    if (!more.rows.length) break
    result.push(...more.rows)
  }
  return result
}

export async function archiveReferences(people = [], { includeHabits = true } = {}) {
  const unique = [...new Set(people)].filter(name => typeof name === 'string' && name.trim())
  const [habits, contacts] = await Promise.all([includeHabits?activeHabits():[], Promise.all(unique.map(search=>listContacts({ search })))])
  return {habits,contacts:contacts.flatMap(result=>result.rows)}
}

// The review supplies fields only. Every branch uses the existing create path
// and never uses an identifier supplied by the model for a record being written.
export async function insertReviewedArchive(draft, _source, { now = new Date(), parsedDay = localDate(now), assertScope = () => {} } = {}) {
  const { module, fields, sub_category } = draft
  const day = localDate(now)
  const recordDay = fields.record_date ? date(fields.record_date,'请选择有效的记录日期。').solar_date : parsedDay
  const planNote = draft.planned ? '计划' : ''
  assertScope()
  switch (module) {
    case 'task': {
      const plan = fields.plan_date ? date(fields.plan_date,'请选择有效的计划日期。') : null
      return saveTask({ title:title(fields.title),plan_date:plan?.solar_date??null,calendar_date:plan,
        subject:text(fields.subject),note:text(fields.note),priority:fields.priority||'normal',
        remind_time:fields.remind_time||null })
    }
    case 'habit_checkin': {
      const habit = matchArchiveHabit(fields.habit_name,await activeHabits())
      assertScope()
      if (!habit) throw new Error('未找到可打卡的习惯。请选择已有习惯。')
      const checkDay = date(fields.check_date || parsedDay,'请选择有效的打卡日期。').solar_date
      if (fields.check_time && !clock.test(fields.check_time)) throw new Error('请选择有效的打卡时间。')
      const checkAt = fields.check_time ? new Date(`${checkDay}T${fields.check_time}:00+08:00`) : null
      return saveEntry({ kind:'checkin',parent_id:habit.id,record_date:checkDay,notes:text(fields.note) }, { create:true,checkAt })
    }
    case 'wanxiang_reading':
      return saveEntry({ kind:'book',title:title(fields.book_title),record_date:recordDay,
        notes:notes(planNote,fields.record_time,fields.excerpt,fields.note),payload:{author:text(fields.author),rating:fields.rating??undefined} }, { create:true })
    case 'wanxiang_sport':
      return saveEntry({ kind:'exercise',title:title(fields.project || sportTypes[fields.sport_type]),record_date:recordDay,
        duration_sec:fields.duration_min==null?0:minutesToSeconds(fields.duration_min),
        notes:notes(planNote,fields.intensity,fields.repetitions!=null?`${fields.repetitions} 次`:null,fields.body_feeling,fields.note),
        payload:{distance:fields.distance_km??undefined} }, { create:true })
    case 'wanxiang_movie':
      return saveEntry({ kind:'movie',title:title(fields.movie_title),record_date:recordDay,poster_url:null,
        status:draft.planned?'wishlist':undefined,
        notes:notes(planNote,fields.record_time,fields.mood,fields.note),payload:{rating:fields.rating??undefined} }, { create:true })
    case 'wanxiang_travel': {
      const details = fields.expenses ?? []
      const local = details.filter(item=>item.currency==='CNY')
      const foreign = details.filter(item=>item.currency!=='CNY')
      const packing = (fields.prep_items ?? []).map(name=>({name,checked:false}))
      const expenses = cleanExpenses(local.map(item=>{
        const category=Object.keys(travelExpenseTypes).find(key=>travelExpenseTypes[key]===item.item)
        return {amount:item.amount,category:category??expenseTypes[fields.category]??'other',note:item.item}
      }))
      const itinerary = notes(fields.date_range,fields.hotel,fields.budget!=null?`预算 ${fields.budget}`:'',
        ...foreign.map(item=>`${item.item} ${item.amount} ${item.currency}`),fields.note)
      const begin = recordDay
      const planned = draft.planned || begin > day || fields.category==='plan'||fields.category==='prep_item'
      const end = fields.return_date ? date(fields.return_date,'请选择有效的返程日期。').solar_date : null
      if (end && end < begin) throw new Error('返程日期不能早于出行日期。')
      return saveEntry({ kind:'trip',title:title(fields.destination),record_date:begin,end_date:planned?null:end,
        status:planned?'planned':'visited',notes:planned?'':text(fields.note),payload:{ itinerary, expenses,
          packing_list:packing,calendar_date:dateFields(begin),
          ...(fields.budget!=null?{budget:fields.budget}:{}),...(fields.hotel?{hotel:fields.hotel}:{}),
          ...(foreign.length?{foreign_expenses:foreign}:{}),...(!planned&&end?{end_calendar_date:dateFields(end)}:{}) } }, { create:true })
    }
    case 'wanxiang_social': {
      const people = fields.people ?? []
      if (!people.length) throw new Error('请填写参与人。')
      const { contacts } = await archiveReferences(people,{includeHabits:false})
      assertScope()
      const contactIds=people.map(name=>matchArchiveContact(name,contacts)?.id).filter(Boolean)
      return saveSocialRecord({ id:crypto.randomUUID(),title:title(text(fields.occasion)||text(fields.meal_type)||people.join('、')),
        type:sub_category==='meetup'?'meet':'meal',people,contact_ids:contactIds,record_date:recordDay,
        cost:fields.expense,content:notes(planNote,fields.relation,fields.location,fields.record_time,fields.occasion,fields.meal_type,fields.note),images:[] },true)
    }
    case 'wanxiang_essay':
      return saveDiaryDay({ id:crypto.randomUUID(),day:recordDay,createOnly:true,
        draft:{content:fields.content,tags:fields.tags??[],images:[]} })
    default:
      throw new Error('请选择归档模块。')
  }
}
