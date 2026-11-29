<script setup>
import { Mail } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import PageHeader from '../components/PageHeader.vue'
import LoadState from '../components/LoadState.vue'
import { cloudUser, supabase } from '../lib/supabase.js'
import { refreshUnreadMessages } from '../lib/webManagement.js'

const rows=ref([]), state=ref('loading'), error=ref(''), page=ref(1), total=ref(0), marking=ref('')
const maxPage=computed(()=>Math.max(1,Math.ceil(total.value/20)))
const format=new Intl.DateTimeFormat('zh-CN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Shanghai'})
let generation=0
function link(value) {
  try { const url=new URL(value); return url.protocol==='https:' && !url.username && !url.password ? url.href : '' }
  catch {return ''}
}
async function load() {
  const current=++generation, owner=cloudUser.value?.id
  if(!owner) return
  state.value='loading';error.value=''
  try {
    const {data,count,error:failure}=await supabase.from('user_messages').select('id,title,body,data,read_at,created_at',{count:'exact'})
      .eq('user_id',owner).order('created_at',{ascending:false}).order('id').range((page.value-1)*20,page.value*20-1)
    if(failure) throw failure
    if(current===generation){rows.value=data;total.value=count ?? 0;state.value=data.length?'ready':'empty'}
    await refreshUnreadMessages()
  } catch { if(current===generation){error.value='暂时无法加载站内信，请重试。';state.value='error'} }
}
async function markRead(row) {
  if(marking.value) return
  const owner=cloudUser.value?.id
  marking.value=row.id;error.value=''
  const readAt=new Date().toISOString()
  try {
    const result=await supabase.from('user_messages').update({read_at:readAt}).eq('user_id',owner).eq('id',row.id)
    if(result.error) throw result.error
    row.read_at=readAt
    await refreshUnreadMessages()
  } catch { error.value='暂时无法标记已读，请重试。' }
  finally {marking.value=''}
}
watch([page,()=>cloudUser.value?.id],load,{immediate:true})
</script>

<template>
  <section class="grid gap-4">
    <PageHeader :eyebrow-icon="Mail" eyebrow-text="消息" title="站内信">
      <template #actions><button class="btn btn-quiet" type="button" :disabled="state==='loading'" @click="load">刷新</button></template>
    </PageHeader>
    <LoadState v-if="state!=='ready'" :state="state" :message="error||'暂无站内信。'" @retry="load" />
    <p v-else-if="error" class="status-error" role="alert">{{ error }}</p>
    <article v-for="row in rows" :key="row.id" class="panel p-4 grid gap-2">
      <h2 class="font-semibold">{{ row.title }} <small v-if="!row.read_at" class="muted">· 未读</small></h2>
      <p class="muted tabular-nums">{{ format.format(new Date(row.created_at)) }}</p>
      <p class="whitespace-pre-wrap break-words">{{ row.body }}</p>
      <div class="flex flex-wrap gap-2 items-center">
        <a v-if="link(row.data?.download_url) && Date.parse(row.data?.expires_at)>Date.now()" class="btn btn-primary" :href="link(row.data.download_url)" rel="noreferrer">下载数据包 · {{ row.data.record_count }} 条</a>
        <span v-else-if="row.data?.download_url" class="muted">数据包下载已到期。</span>
        <a v-if="link(row.data?.github_url)" class="btn btn-quiet" :href="link(row.data.github_url)" target="_blank" rel="noopener noreferrer">本地版 GitHub</a>
        <button v-if="!row.read_at" type="button" class="btn btn-quiet" :disabled="Boolean(marking)" @click="markRead(row)">标为已读</button>
      </div>
    </article>
    <div v-if="maxPage>1" class="flex gap-2 items-center"><button class="btn btn-quiet" type="button" :disabled="page===1" @click="page--">上一页</button>
      <span class="tabular-nums">{{ page }} / {{ maxPage }}</span>
      <button class="btn btn-quiet" type="button" :disabled="page>=maxPage" @click="page++">下一页</button></div>
  </section>
</template>
