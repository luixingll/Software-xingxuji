import { localDate, parseDate } from './dates.js'

const text = (value, limit) => typeof value==='string' ? value.trim().slice(0,limit) : ''
const validDay = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(+parseDate(value)) && localDate(parseDate(value))===value
const id = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

export function localSocialDetails(input = {}) {
  input ??= {}
  const shares = Number(input.shares)
  return { mood:text(input.mood,20), meetAgain:input.meetAgain===true,
    shares:Number.isInteger(shares) && shares>1 && shares<=100 ? shares : null }
}

export function localContactDetails(input = {}) {
  input ??= {}
  const closeness = Number(input.closeness)
  return { metOn:validDay(input.metOn) ? input.metOn : null, socialHandle:text(input.socialHandle,160),
    howMet:text(input.howMet,120), keepInTouch:input.keepInTouch===true,
    closeness:Number.isInteger(closeness) && closeness>=1 && closeness<=5 ? closeness : null }
}

export function localWishDetails(input = {}, targetMonth) {
  input ??= {}
  const steps = (Array.isArray(input.steps) ? input.steps : []).slice(0,30)
    .map(step=>({ name:text(step?.name,120), done:step?.done===true })).filter(step=>step.name)
  const related = (Array.isArray(input.related) ? input.related : []).slice(0,6).flatMap(row =>
    ['book','trip','essay'].includes(row?.kind) && id.test(row.id ?? '')
      ? [{kind:row.kind,id:row.id,title:text(row.title,120)}] : [])
  return { steps,related,tags:[...new Set(text(input.tags,600).split(/[,，、]/).map(tag=>text(tag,40)).filter(Boolean))].join('、'),
    targetDay:targetMonth && validDay(input.targetDay) && input.targetDay.startsWith(targetMonth) ? input.targetDay : null }
}
