import {recordStatuses, wanxiangRange} from '../lib/wanxiang.js'
import { reactive, watch } from 'vue'

const filters = new Map()
const validMonth = /^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/
const statuses = {...recordStatuses,wish:{pending:'未实现',fulfilled:'已实现'},diary:{photos:'有照片',tags:'有标签'}}
export const filterStatuses = module => statuses[module]
const blank = () => ({range:'month',yearMonth:null,archived:0,status:null,categoryId:null})

export function useFilterStore(module) {
  if (filters.has(module)) return filters.get(module)
  const key = 'xxj:filter:'+module
  const state = reactive(blank())
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    if (saved) {
      state.range = ['month','year','all'].includes(saved.range) ? saved.range : 'month'
      state.yearMonth = validMonth.test(saved.yearMonth) ? saved.yearMonth : null
      state.archived = saved.archived===1 ? 1 : 0
      state.status = Object.hasOwn(filterStatuses(module) ?? {},saved.status) ? saved.status : null
      state.categoryId = typeof saved.categoryId==='string' && saved.categoryId.startsWith(module+':') ? saved.categoryId : null
    }
  } catch {}
  watch(state, () => {
    try { localStorage.setItem(key,JSON.stringify(state)) } catch {}
  },{flush:'sync'})
  const view = { state, clear:()=>Object.assign(state,blank()) }
  filters.set(module,view)
  return view
}

export const filterRange=(state,today)=>wanxiangRange(state.yearMonth?'specific':state.range,state.yearMonth||'',today)
