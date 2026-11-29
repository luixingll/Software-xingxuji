import { ref } from 'vue'
import { appStore } from '../stores/appStore.js'
import { cloudUser, supabase } from './supabase.js'

export const isWebAccount = !appStore.localArchive && Boolean(supabase)
export const isAdministrator = ref(false)
export const unreadMessages = ref(0)

export async function checkAdministrator() {
  const owner = isWebAccount && cloudUser.value?.id
  if (!owner) { isAdministrator.value = false; return false }
  const {data,error} = await supabase.rpc('is_site_admin')
  if (cloudUser.value?.id!==owner) return false
  isAdministrator.value = !error && data===true
  return isAdministrator.value
}

export async function refreshUnreadMessages() {
  const owner = isWebAccount && cloudUser.value?.id
  if (!owner) { unreadMessages.value = 0; return }
  const {count,error} = await supabase.from('user_messages').select('id',{count:'exact',head:true})
    .eq('user_id',owner).is('read_at',null)
  if (cloudUser.value?.id===owner && !error) unreadMessages.value = count ?? 0
}

export async function managementRequest(name, {method='GET',query={},body}={}) {
  if (!isWebAccount || !cloudUser.value?.id) throw Error('请在网页端登录。')
  const search=new URLSearchParams(Object.entries(query).filter(([,value])=>value!=null && value!==''))
  const {data,error}=await supabase.functions.invoke(name+(search.size?'?'+search:''),{method,body,timeout:140_000})
  if (!error) return data
  const detail=await error.context?.json?.().catch(()=>null)
  throw Error(detail?.message || '操作暂时无法完成，请稍后重试。')
}
