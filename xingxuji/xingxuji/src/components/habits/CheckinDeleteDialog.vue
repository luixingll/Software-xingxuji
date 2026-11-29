<script setup>
import { ref } from 'vue'
import { activeArchiveId, deleteHabitCheckin } from '../../repository/index.ts'
import CenteredDialog from '../CenteredDialog.vue'

const props = defineProps({ entry: { type: Object, required: true } })
const emit = defineEmits(['close', 'deleted'])
const pending = ref(false)
const error = ref('')

async function remove() {
  if (pending.value) return
  pending.value = true
  error.value = ''
  try {
    await deleteHabitCheckin(props.entry.id)
    emit('deleted')
  } catch (failure) {
    error.value = failure.message
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <CenteredDialog title="删除打卡" :busy="pending" @close="emit('close')">
    <form @submit.prevent="remove">
      <p class="break-words">{{ entry.title }} · {{ entry.record_date }}</p>
      <p class="muted">{{ activeArchiveId ? '打卡与备注将移入回收站，可在 30 天内恢复。' : '删除后，这一天的打卡和备注将无法恢复。' }}</p>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <footer class="centered-dialog-actions">
        <button class="btn btn-quiet" type="button" autofocus :disabled="pending" @click="emit('close')">取消</button>
        <button class="btn btn-danger" type="submit" :disabled="pending">{{ pending ? '正在删除…' : '确认删除' }}</button>
      </footer>
    </form>
  </CenteredDialog>
</template>
