<script setup>
import { isLocked } from '../../lib/privacy.js'
import { computed,ref,watch } from 'vue'
import CenteredDialog from '../CenteredDialog.vue'
import { cloudUser,supabase } from '../../lib/supabase.js'
import { notifyChanged } from '../../lib/recordChanges.js'
import { changeWebRecordTrash,listWebRecordTrash,webTrashModules,webTrashPageSize } from '../../repository/cloud/recordTrash.js'

const owner = computed(()=>cloudUser.value?.id)
const opened = ref(false)
const page = ref(1)
const rows = ref([])
const total = ref(0)
const pages = computed(()=>Math.max(1,Math.ceil(total.value/webTrashPageSize)))
const loading = ref(false)
const changing = ref(false)
const purgeTarget = ref(null)
const errorMessage = ref('')
const notice = ref('')
let revision = 0

const date = new Intl.DateTimeFormat('zh-CN',{ month:'short',day:'numeric' })
function title(row) {
  const { title,name,content } = row.payload ?? {}
  const label = [title,name,content].find(value=>typeof value==='string' && value.trim())
  return label?.trim().slice(0,72) || '未命名记录'
}

async function load(next = page.value) {
  const account = owner.value
  if (!account || !opened.value) return
  const current = ++revision
  loading.value = true
  errorMessage.value = ''
  try {
    const result = await listWebRecordTrash(supabase,account,next,Object.keys(webTrashModules).filter(kind => !isLocked(kind)))
    if (current!==revision || account!==owner.value) return
    total.value = result.total
    if (next>pages.value) {
      await load(pages.value)
      return
    }
    page.value = next
    rows.value = result.rows.filter(row => !isLocked(row.entity))
  } catch {
    if (current===revision) errorMessage.value = '暂时无法读取回收站，请稍后重试。'
  } finally {
    if (current===revision) loading.value = false
  }
}

watch([opened,owner], ([visible]) => {
  revision++
  rows.value = []
  total.value = 0
  page.value = 1
  loading.value = false
  errorMessage.value = ''
  notice.value = ''
  purgeTarget.value = null
  if (visible) void load()
})

async function change(row,purge) {
  if (changing.value || loading.value || !opened.value || !owner.value) return
  const account = owner.value
  changing.value = true
  notice.value = ''
  errorMessage.value = ''
  try {
    await changeWebRecordTrash(supabase,row,purge)
    if (account!==owner.value) return
    purgeTarget.value = null
    notice.value = purge ? '已永久删除这条记录。' : '记录已恢复。'
    notifyChanged()
    await load()
  } catch (failure) {
    if (account!==owner.value) return
    purgeTarget.value = null
    errorMessage.value = failure instanceof Error ? failure.message : '操作暂时无法完成，请稍后重试。'
  } finally { changing.value = false }
}
</script>

<template>
  <details v-if="owner" class="panel profile-section" @toggle="opened = $event.currentTarget.open">
    <summary class="min-h-11 cursor-pointer">
      <span class="font-semibold">记录回收站</span>
    </summary>
    <div class="grid gap-3">
      <p class="muted">专注、阅读、观影等记录在回收站保留 30 天。</p>
      <p v-if="errorMessage" class="status-error" role="alert">{{ errorMessage }}</p>
      <p v-if="notice" role="status">{{ notice }}</p>
      <button v-if="errorMessage" type="button" class="btn btn-quiet justify-self-start" :disabled="loading"
        @click="load()">重试</button>
      <p v-if="loading" class="muted" role="status">正在读取回收站…</p>
      <p v-else-if="!errorMessage && !rows.length" class="muted">回收站为空。</p>
      <ul v-if="rows.length" class="grid gap-2">
        <li v-for="row in rows" :key="row.entity+':'+row.uuid" class="web-record-trash-line">
          <div class="min-w-0">
            <p class="break-words">{{ title(row) }}</p>
            <p class="muted text-sm">{{ webTrashModules[row.entity] }} · {{ date.format(new Date(row.deleted_at)) }} 删除</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="btn btn-quiet" :disabled="changing || loading" @click="change(row,false)">恢复</button>
            <button type="button" class="btn btn-quiet" :disabled="changing || loading" @click="purgeTarget = row">永久删除</button>
          </div>
        </li>
      </ul>
      <div v-if="pages>1" class="flex flex-wrap items-center gap-2">
        <button type="button" class="btn btn-quiet" :disabled="changing || loading || page<=1" @click="load(page-1)">上一页</button>
        <span class="muted tabular-nums">{{ page }} / {{ pages }} · 共 {{ total }} 条</span>
        <button type="button" class="btn btn-quiet" :disabled="changing || loading || page>=pages" @click="load(page+1)">下一页</button>
      </div>
    </div>
    <Teleport to="body">
      <CenteredDialog v-if="purgeTarget" title="永久删除记录？" :busy="changing" @close="purgeTarget = null">
        <p class="muted">永久删除「{{ title(purgeTarget) }}」后无法恢复，关联的云端图片也将清理。</p>
        <div class="centered-dialog-actions">
          <button type="button" class="btn btn-quiet" :disabled="changing" @click="purgeTarget = null">取消</button>
          <button type="button" class="btn btn-danger" :disabled="changing" @click="change(purgeTarget,true)">确认永久删除</button>
        </div>
      </CenteredDialog>
    </Teleport>
  </details>
</template>

<style scoped>
.web-record-trash-line { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .5rem; border-top: 1px solid var(--line); padding-top: .65rem; }
.btn { min-height: 44px; }
</style>
