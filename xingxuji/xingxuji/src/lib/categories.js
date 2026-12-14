export const categoryPinLimit = 4
export function appendCategoryPin(ids, id) {
  return ids.length >= categoryPinLimit || ids.includes(id) ? ids : [...ids, id]
}

import { socialTypeLabel } from './socialRecords.js'

export const categoryModules = {
  book:['文学','科幻','社科','历史','技术','其他'],
  movie:['剧情','科幻','喜剧','动画','纪录片'],
  exercise:['训练','比赛','休闲'],
  trip:['城市','自然','人文','美食','自驾'],
  social:['聚餐','喝茶','出游','通话'],
  essay:['随想','复盘','计划','摘录'],
  wish:['想做','想去','想拥有'],
  diary:['日常','心情','复盘','摘录'],
  contact:['家人','朋友','同学','同事','其他'],
}

const relations = { family:'家人',friend:'朋友',classmate:'同学',colleague:'同事',teacher:'师长',other:'其他' }
export const categoryKey = name => name.replace(/\s+/gu,'').toLowerCase()
export const categoryId = (module,name) => module+':'+categoryKey(name)
export const categoryName = value => Array.from(String(value ?? '').trim()).slice(0,12).join('').trim()

export function legacyCategories(module,row) {
  if (module==='movie') return String(row.payload?.genres || (row.type==='other'?'':row.type) || '').split(/[,，、/]/u).map(name=>name.trim()).filter(Boolean)
  if (module==='social') return [socialTypeLabel(row)].filter(Boolean)
  if (module==='contact') return [relations[row.relation]].filter(Boolean)
  return module==='wish' && row.category ? [row.category] : []
}

export function categoryFor(module,row) {
  if (!row) return null
  if (Object.hasOwn(row,'category_id')) return row.category_id
  const [name] = legacyCategories(module,row)
  return name ? categoryId(module,name) : null
}

export function matchesCategory(module,row,id) {
  return !id || categoryFor(module,row)===id
}

export function categoryField(row) {
  return Object.hasOwn(row,'category_id') ? { category_id:row.category_id || null } : {}
}
