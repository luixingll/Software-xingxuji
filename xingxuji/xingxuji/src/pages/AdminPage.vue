<script setup>
import { ShieldCheck } from 'lucide-vue-next'
import { computed, onUnmounted, ref, watch } from 'vue'
import PageHeader from '../components/PageHeader.vue'
import LoadState from '../components/LoadState.vue'
import { cloudUser } from '../lib/supabase.js'
import { managementRequest } from '../lib/webManagement.js'

const tab=ref('users'), q=ref(''), start=ref(''), end=ref(''), status=ref(''), page=ref(1)
const rows=ref([]), total=ref(0), state=ref('loading'), error=ref('')
const detail=ref(null), selection=ref(''), detailState=ref('empty'), detailError=ref('')
const busy=ref(''), message=ref(''), latestPackage=ref(null), confirmation=ref(''), confirmed=ref(false)
const confirmationInput=ref('')
const confirmDialog=ref(null)
const statusNames={active:'正常',unconfirmed:'待验证',banned:'已封禁'}
const moduleNames={focus:'专注',book:'阅读',exercise:'运动',movie:'观影',trip:'旅行',social:'情谊',habit:'习惯',
  checkin:'习惯打卡',countdown:'重要日',task:'待办',diary:'日记',wishlist:'愿望',wish_log:'愿望记录',contacts:'联系人'}
const actionNames={view_detail:'查看详情',export_package:'导出数据包',send_notice:'发送通知',purge_old:'清理历史',purge_all:'清除全部历史记录',delete_account:'删除账号',access_denied:'拒绝访问'}
const purgeAllLabel='清除全部历史记录'
const confirmationTitles={purge:'清理历史记录',purgeAll:purgeAllLabel,delete:'永久删除账号'}
const canConfirm=computed(()=>confirmed.value&&(confirmation.value!=='purgeAll'||confirmationInput.value.trim()===purgeAllLabel))
const maxPage=computed(()=>Math.max(1,Math.ceil(total.value/20)))
const dateFormat=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'short'})
const time=value=>value && Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : '—'
const number=value=>Number(value ?? 0).toLocaleString('zh-CN')
const bytes=value=>Number(value)>=1048576 ? `${(value/1048576).toFixed(2)} MB` : `${(Number(value ?? 0)/1024).toFixed(1)} KB`
const own=computed(()=>detail.value?.user_id===cloudUser.value?.id)
let timer, listRequest=0, detailRequest=0

async function load() {
  clearTimeout(timer)
  const current=++listRequest
  state.value='loading'; error.value=''
  try {
    const result=await managementRequest(tab.value==='users'?'admin-users-list':'admin-audit',{
      query:tab.value==='users'?{q:q.value,start:start.value,end:end.value,status:status.value,page:page.value}:{page:page.value}})
    if(current!==listRequest) return
    rows.value=result.rows; total.value=result.total
    state.value=rows.value.length?'ready':'empty'
  } catch(cause){ if(current===listRequest){error.value=cause.message;state.value='error'} }
}

watch(q,()=>{
  clearTimeout(timer); listRequest++; state.value='loading'
  timer=setTimeout(()=>{ if(page.value!==1) page.value=1; else void load() },300)
})
watch([tab,start,end,status],()=>{ if(page.value!==1) page.value=1; else void load() })
watch(page,load,{immediate:true})
onUnmounted(()=>{clearTimeout(timer);listRequest++;detailRequest++})

function switchTab(next) {
  if (tab.value===next) return
  closeDetail(); latestPackage.value=null; message.value=''; tab.value=next
}

async function loadDetail(id=selection.value,{keepMessage=false}={}) {
  const current=++detailRequest
  selection.value=id; detail.value=null; detailState.value='loading'; detailError.value=''
  if(!keepMessage){message.value='';latestPackage.value=null}
  try {
    const result=await managementRequest('admin-user-detail',{query:{user_id:id}})
    if(current===detailRequest){detail.value=result;detailState.value='ready'}
  } catch(cause){if(current===detailRequest){detailError.value=cause.message;detailState.value='error'}}
}

function closeDetail() {
  detailRequest++; selection.value=''; detail.value=null; detailState.value='empty'; detailError.value=''
}

function ask(action) {
  confirmation.value=action; confirmed.value=false; confirmationInput.value=''; confirmDialog.value.showModal()
}

async function act(action) {
  if(busy.value || !detail.value) return
  const isPurge=action==='purge'||action==='purgeAll'
  if((isPurge||action==='delete')&&!canConfirm.value) return
  const account=detail.value
  const targets={export:'admin-user-export',notify:'admin-user-notify',purge:'admin-user-purge-old',purgeAll:'admin-user-purge-old',delete:'admin-user-delete'}
  const body={export_id:account.package?.id,confirmed:confirmed.value}
  if(action==='purgeAll') Object.assign(body,{scope:'all',confirmation_text:confirmationInput.value.trim()})
  busy.value=action;message.value='';detailError.value=''
  if(confirmDialog.value?.open) confirmDialog.value.close()
  try {
    const result=await managementRequest(targets[action],{method:action==='delete'?'DELETE':'POST',query:{user_id:account.user_id},
      body})
    if(action==='export'){latestPackage.value=result;message.value='数据包已生成。'}
    if(action==='notify') message.value='存储空间提醒已发送。'
    if(isPurge || action==='delete') {
      const removed=action==='delete'?'账号已删除':action==='purgeAll'?'全部历史记录已清除':'历史记录已清理'
      message.value=`${removed}，共 ${number(result.removed)} 条。图片删除 ${number(result.cleanup.released_files)} 个，释放 ${bytes(result.cleanup.released_bytes)}。`
      if(result.cleanup.pending) message.value+=` 还有 ${number(result.cleanup.pending)} 个文件正在清理，系统会自动重试。`
      if(action==='delete'){latestPackage.value=result.package;closeDetail()}
      await load()
    }
    if(action==='export'||isPurge) await loadDetail(account.user_id,{keepMessage:true})
  } catch(cause){detailError.value=cause.message}
  finally{busy.value='';confirmed.value=false}
}
</script>

<template>
  <section class="grid gap-4 admin-page">
    <PageHeader :eyebrow-icon="ShieldCheck" eyebrow-text="管理" title="后台管理" />
    <div class="flex flex-wrap gap-2" aria-label="后台视图">
      <button class="btn" :class="tab==='users'?'btn-primary':'btn-quiet'" type="button" :disabled="Boolean(busy)" @click="switchTab('users')">注册用户</button>
      <button class="btn" :class="tab==='audit'?'btn-primary':'btn-quiet'" type="button" :disabled="Boolean(busy)" @click="switchTab('audit')">审计日志</button>
    </div>
    <p v-if="message" class="status-success" role="status">{{ message }}</p>
    <p v-if="latestPackage" class="panel p-3"><a class="text-button" :href="latestPackage.download_url" rel="noreferrer">下载 {{ latestPackage.file_name }}</a>
      <span class="muted"> · {{ bytes(latestPackage.bytes) }} · {{ number(latestPackage.record_count) }} 条 · {{ time(latestPackage.expires_at) }} 到期</span></p>

    <section v-if="selection && tab==='users'" class="panel p-4 grid gap-3" aria-label="用户详情">
      <div class="flex flex-wrap justify-between gap-2 items-center"><h2 class="font-semibold">用户详情</h2>
        <button type="button" class="btn btn-quiet" :disabled="Boolean(busy)" @click="closeDetail">关闭</button></div>
      <LoadState v-if="detailState!=='ready'" :state="detailState" :message="detailError" @retry="loadDetail()" />
      <template v-if="detail">
        <div class="flex flex-wrap gap-3 items-center">
          <img v-if="detail.avatar_url" :src="detail.avatar_url" alt="" referrerpolicy="no-referrer" class="admin-avatar" />
          <div class="min-w-0"><strong>{{ detail.nickname || '未设昵称' }}</strong><p class="break-all">{{ detail.email || '无邮箱' }}</p></div>
          <span class="muted">{{ detail.role==='admin'?'管理员':'普通用户' }} · {{ statusNames[detail.status] }}</span>
        </div>
        <p class="muted">注册 {{ time(detail.created_at) }} · 最后活跃 {{ time(detail.last_sign_in_at) }}</p>
        <p class="tabular-nums">共 {{ number(detail.total) }} 条 · 照片 {{ number(detail.photos) }} 张 · 云端占用约 {{ bytes(detail.bytes) }}</p>
        <div class="admin-table"><table><caption class="sr-only">各模块记录数</caption><thead><tr><th>模块</th><th>近 7 天</th><th>更早</th><th>合计</th></tr></thead>
          <tbody><tr v-for="mod in detail.modules" :key="mod.module"><td>{{ moduleNames[mod.module] || mod.module }}</td><td>{{ number(mod.recent) }}</td>
            <td>{{ number(mod.older) }}</td><td>{{ number(mod.total) }}</td></tr></tbody></table></div>
        <p v-if="detail.package" class="muted">最近数据包于 {{ time(detail.package.created_at) }} 生成，{{ time(detail.package.expires_at) }} 到期。</p>
        <p v-else class="muted">导出数据包后可清理历史或发送存储提醒。</p>
        <p v-if="detailError" class="status-error" role="alert">{{ detailError }}</p>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary" type="button" :disabled="Boolean(busy)" @click="act('export')">{{ busy==='export'?'正在导出…':'导出数据包' }}</button>
          <button class="btn btn-quiet" type="button" :disabled="Boolean(busy)||!detail.package" @click="act('notify')">发送存储不足通知</button>
          <button class="btn btn-quiet" type="button" :disabled="Boolean(busy)||!detail.purge_ready||!detail.purgeable" @click="ask('purge')">清理 7 天前数据</button>
          <button class="btn btn-danger" type="button" :disabled="Boolean(busy)||!detail.purge_ready||!detail.purgeable_all" @click="ask('purgeAll')">{{ purgeAllLabel }}</button>
          <button class="btn btn-danger" type="button" :disabled="Boolean(busy)||own" @click="ask('delete')">删除账号</button>
        </div>
      </template>
    </section>

    <section class="panel p-4 grid gap-3">
      <div v-if="tab==='users'" class="admin-filters">
        <label class="field">搜索<input v-model="q" type="search" maxlength="120" placeholder="邮箱或昵称" /></label>
        <label class="field">状态<select v-model="status"><option value="">全部</option><option v-for="(label,key) in statusNames" :key="key" :value="key">{{ label }}</option></select></label>
        <label class="field">注册起始<input v-model="start" type="date" :max="end||undefined" /></label>
        <label class="field">注册结束<input v-model="end" type="date" :min="start||undefined" /></label>
      </div>
      <LoadState v-if="state!=='ready'" :state="state" :message="error || (state==='empty' ? '暂无符合条件的记录。' : '')" @retry="load" />
      <div v-else-if="tab==='users'" class="admin-table"><table>
        <caption class="sr-only">注册用户列表</caption><thead><tr><th>邮箱</th><th>昵称</th><th>注册时间</th><th>最后活跃</th><th>总数</th><th>近 7 天 / 更早</th><th>图片 / 占用</th><th>操作</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.user_id"><td>{{ row.email || '—' }}</td><td>{{ row.nickname || '—' }}</td>
          <td>{{ time(row.created_at) }}</td><td>{{ time(row.last_sign_in_at) }}</td><td>{{ number(row.total) }}</td>
          <td>{{ number(row.recent) }} / {{ number(row.older) }}</td><td>{{ number(row.photos) }} / {{ bytes(row.bytes) }}</td>
          <td><button type="button" class="btn btn-quiet" :disabled="Boolean(busy)" @click="loadDetail(row.user_id)">详情</button></td></tr></tbody></table></div>
      <ul v-else class="grid gap-2">
        <li v-for="row in rows" :key="row.id" class="admin-audit-row"><strong>{{ actionNames[row.action] }}</strong> · {{ time(row.created_at) }}
          <p class="muted break-all">操作人 {{ row.actor_id || '未认证' }} · 目标 {{ row.target_user_id || '—' }}</p>
          <p v-if="row.record_count!=null" class="muted">记录 {{ number(row.record_count) }} 条 · 文件 {{ number(row.photo_count) }} 个</p>
          <details v-if="row.before_data || row.after_data"><summary>查看操作数据</summary><pre>{{ JSON.stringify({ 操作前:row.before_data,操作后:row.after_data },null,2) }}</pre></details>
        </li>
      </ul>
      <div class="flex flex-wrap gap-2 items-center" aria-label="分页">
        <button class="btn btn-quiet" type="button" :disabled="page<=1||state==='loading'" @click="page--">上一页</button>
        <span class="tabular-nums">{{ page }} / {{ maxPage }} · 共 {{ number(total) }} 条</span>
        <button class="btn btn-quiet" type="button" :disabled="page>=maxPage||state==='loading'" @click="page++">下一页</button>
      </div>
    </section>

    <dialog ref="confirmDialog" class="panel backup-dialog" aria-labelledby="admin-confirm-title" @cancel="confirmed=false">
      <h2 id="admin-confirm-title">{{ confirmationTitles[confirmation] }}</h2>
      <p v-if="detail && confirmation==='delete'">将永久删除用户 {{ detail.email || detail.user_id }} 及其全部数据（日记 {{ number(detail.modules.find(row=>row.module==='diary')?.total) }} 篇、待办 {{ number(detail.modules.find(row=>row.module==='task')?.total) }} 项、记录 {{ number(detail.total) }} 条、照片 {{ number(detail.photos) }} 张）。此操作不可恢复。删除前会自动导出一份数据包。</p>
      <template v-else-if="detail && confirmation==='purgeAll'">
        <p>将清除 {{ detail.email || detail.user_id }} 的 {{ number(detail.purgeable_all) }} 条云端历史记录及相关图片，范围包括今天和最近 7 天。账号、习惯、愿望、重要日、联系人，以及今天和未来仍待完成的任务将保留。</p>
        <p>清除后只能通过已导出的数据包恢复。开启云同步的设备会同步这些删除。</p>
        <label class="field">请输入「{{ purgeAllLabel }}」以确认
          <input v-model="confirmationInput" type="text" autocomplete="off" maxlength="30" />
        </label>
      </template>
      <p v-else-if="detail">将清理 {{ detail.cutoff }} 之前的 {{ number(detail.purgeable) }} 条历史数据。近 7 天的记录与现有习惯、愿望会保留。</p>
      <label class="min-h-11 flex items-center gap-2"><input v-model="confirmed" type="checkbox" /> 我已确认影响范围</label>
      <div class="flex gap-2"><button class="btn btn-quiet" type="button" @click="confirmDialog.close()">取消</button>
        <button class="btn btn-danger" type="button" :disabled="!canConfirm||Boolean(busy)" @click="act(confirmation)">确认执行</button></div>
    </dialog>
  </section>
</template>

<style scoped>
.admin-filters { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr)); gap:.75rem; }
.admin-table { overflow-x:auto; }
.admin-table table { width:100%; border-collapse:collapse; text-align:start; font-variant-numeric:tabular-nums; }
.admin-table :is(td,th) { padding:.6rem; border-bottom:1px solid var(--line); text-align:start; }
.admin-table th { white-space:nowrap; }
.admin-avatar { width:3rem; height:3rem; border-radius:50%; object-fit:cover; }
.admin-audit-row { padding-block:.65rem; border-bottom:1px solid var(--line); }
.admin-audit-row pre { overflow:auto; }
</style>
