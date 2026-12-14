import {categoryFor,appendCategoryPin,categoryPinLimit} from '../lib/categories.js'
import { reactive } from 'vue'
import { useFilterStore } from './useFilterStore.js'
import { categoryKey, categoryName } from '../lib/categories.js'
import { deleteCategory, readCategories, scopeForCategories, writeCategories } from '../repository/categories.ts'

const state = reactive({ byModule:{}, visibleIds:{}, errors:{} })
const requests = new Map()
const scoped = module => scopeForCategories()+':'+module
const storageKey = module => 'xxj:cat-visible:'+module

function remembered(module, scope) {
  try { return JSON.parse(localStorage.getItem(storageKey(module)))?.[scope] } catch { return null }
}
const list = module => state.byModule[scoped(module)] ?? []
const visible = module => {
  const rows = list(module)
  const ids = state.visibleIds[scoped(module)]
  return ids ? ids.map(id=>rows.find(row=>row.id===id)).filter(Boolean) : []
}

function setVisible(module,ids) {
  const scope = scopeForCategories()
  const allowed = new Set(list(module).map(row=>row.id))
  const next = [...new Set(ids)].filter(id=>allowed.has(id)).slice(0,categoryPinLimit)
  state.visibleIds[scoped(module)] = next
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(module))) ?? {}
    localStorage.setItem(storageKey(module),JSON.stringify({...saved,[scope]:next}))
  } catch {}
}

async function load(module) {
  const scope = scopeForCategories()
  const key = scoped(module)
  if (!scope || state.byModule[key]) return
  if (requests.has(key)) return requests.get(key)
  const request = readCategories(module,scope).then(rows=>{
    state.byModule[key] = rows
    const saved = remembered(module,scope)
    state.visibleIds[key] ??= []
    if (scoped(module)===key) setVisible(module,Array.isArray(saved)?saved:rows.map(row=>row.id))
    delete state.errors[key]
  }).catch(error=>{state.errors[key] = error.message}).finally(()=>requests.delete(key))
  requests.set(key,request)
  return request
}

async function create(module,input) {
  const name = categoryName(input)
  if (!name) throw new Error('请输入分类名称。')
  await load(module)
  const key = scoped(module), scope = scopeForCategories()
  if (state.errors[key]) throw new Error(state.errors[key])
  const rows = list(module), name_key = categoryKey(name)
  const existing = rows.find(row=>row.name_key===name_key)
  if (existing) return { row:existing, duplicate:true }
  const row = { id:module+':'+crypto.randomUUID(), module,name,name_key,
    sort:(rows.at(-1)?.sort ?? -1)+1,is_system:0,created_at:Date.now() }
  await writeCategories(scope,[row])
  state.byModule[key] = [...rows,row]
  if (key===scoped(module)) setVisible(module,appendCategoryPin(visible(module).map(item=>item.id),row.id))
  return { row,duplicate:false }
}

async function reorder(module,ids) {
  const key = scoped(module), scope = scopeForCategories()
  const seen = new Set(ids)
  const current = list(module)
  const ordered = [...ids.map(id=>current.find(row=>row.id===id)).filter(Boolean),...current.filter(row=>!seen.has(row.id))]
    .map((row,sort)=>({...row,sort}))
  await writeCategories(scope,ordered)
  state.byModule[key] = ordered
}

async function rename(module,id,input) {
  const key = scoped(module), scope = scopeForCategories(), rows = list(module)
  const name = categoryName(input), name_key = categoryKey(name)
  if (!name) throw new Error('请输入分类名称。')
  if (rows.some(row=>row.id!==id && row.name_key===name_key)) throw new Error('已有这个分类')
  const row = rows.find(row=>row.id===id)
  if (!row) return
  const next = {...row,name,name_key}
  await writeCategories(scope,[next])
  state.byModule[key] = rows.map(item=>item.id===id?next:item)
}

async function remove(module,row) {
  const key = scoped(module), scope = scopeForCategories()
  await deleteCategory(scope,row)
  state.byModule[key] = state.byModule[key].filter(item=>item.id!==row.id)
  if (key===scoped(module)) {
    setVisible(module,visible(module).map(item=>item.id))
    const filter=useFilterStore(module).state
    if (filter.categoryId===row.id) filter.categoryId=null
  }
}

window.addEventListener('xingxuji:categories-restored',()=>{
  const scope=scopeForCategories()
  for (const key of Object.keys(state.byModule)) {
    if (!key.startsWith(scope+':')) continue
    delete state.byModule[key]
    void load(key.slice(scope.length+1))
  }
})

const store = { state,list,visible,load,create,reorder,setVisible,rename,remove,scope:scopeForCategories,
  error: module=>state.errors[scoped(module)],
  name:(module,row)=>list(module).find(item=>item.id===categoryFor(module,row))?.name }
export const useCategoryStore = () => store
