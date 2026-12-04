<script setup>
import { FileText } from 'lucide-vue-next'
import { shallowRef, watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import PageHeader from '../components/PageHeader.vue'
import { readSearchDetail, searchKinds } from '../lib/recordSearch.js'
import { formatDuration } from '../utils/format.js'

const route = useRoute()
const record = shallowRef(null), error = shallowRef(''), pending = shallowRef(true)
watchEffect(async onCleanup => {
  const { kind,id } = route.params
  let current = true
  onCleanup(()=>{ current = false })
  pending.value = true
  error.value = ''
  record.value = null
  try {
    const row = await readSearchDetail(kind,id)
    if (current) record.value = row
  } catch {
    if (current) error.value = '暂时无法读取这条记录。'
  } finally {
    if (current) pending.value = false
  }
})
</script>

<template>
  <PageHeader :eyebrow-icon="FileText" :eyebrow-text="searchKinds[route.params.kind]" :title="record?.title || '记录详情'"
    show-back :back-to="{name:'search'}" back-label="搜索" />
  <p v-if="pending" role="status" class="muted">正在读取记录…</p>
  <p v-else-if="error" role="alert" class="status-error">{{ error }}</p>
  <p v-else-if="!record" class="empty-state">这条记录已不可用。</p>
  <section v-else class="panel grid gap-3 p-4">
    <p class="muted">{{ record.record_date }}<template v-if="record.is_archived"> · 已归档</template></p>
    <p v-if="record.kind==='focus'">{{ formatDuration(record.duration_sec).text }}</p>
    <p v-if="record.kind==='countdown' && record.end_date">目标日期 {{ record.end_date }}</p>
    <p v-if="record.kind==='habit'">每周目标 {{ record.payload?.frequency ?? 7 }} 次</p>
    <p v-if="record.notes" class="whitespace-pre-wrap break-words">{{ record.notes }}</p>
    <RouterLink class="btn btn-quiet justify-self-start" :to="{name:record.kind==='focus' ? 'study' : 'habits'}">
      {{ record.kind==='focus' ? '前往时光小屋' : '前往岁月循记' }}
    </RouterLink>
  </section>
</template>
