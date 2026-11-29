<script setup>
import { onMounted, ref } from 'vue'
import { activeArchiveId, countHabitCheckins, deleteHabit } from '../../repository/index.ts'
import CenteredDialog from '../CenteredDialog.vue'

const props = defineProps({ habit: { type: Object, required: true } })
const emit = defineEmits(['close', 'deleted'])
const count = ref(null)
const counting = ref(false)
const deleting = ref(false)
const error = ref('')

async function loadCount() {
  counting.value = true
  count.value = null
  try {
    count.value = await countHabitCheckins(props.habit.id)
  } catch (failure) {
    error.value = failure.message
  } finally {
    counting.value = false
  }
}

async function confirmDelete() {
  if (count.value === null || counting.value || deleting.value) return
  deleting.value = true
  error.value = ''
  try {
    await deleteHabit(props.habit.id, count.value)
    emit('deleted')
  } catch (failure) {
    await loadCount()
    if (count.value !== null) {
      error.value = failure.message === '打卡记录数已变化，请重新打开删除确认。'
        ? '打卡记录数已变化，请核对最新条数后再次确认。'
        : failure.message
    }
  } finally {
    deleting.value = false
  }
}

onMounted(loadCount)
</script>

<template>
  <CenteredDialog :title="activeArchiveId ? '将习惯移入回收站？' : '永久删除习惯？'" :busy="deleting" @close="emit('close')">
    <p class="habit-delete-name">「{{ habit.title }}」</p>
    <p v-if="count !== null">将连同 {{ count }} 条打卡记录{{ activeArchiveId ? '移入回收站，可在 30 天内恢复。' : '一并永久删除，不可恢复。' }}</p>
    <p v-else-if="counting" class="muted" role="status">正在查询打卡记录数…</p>
    <p v-if="error" class="status-error" role="alert">{{ error }}</p>
    <footer class="centered-dialog-actions">
      <button class="btn btn-quiet" type="button" autofocus :disabled="deleting" @click="emit('close')">取消</button>
      <button v-if="count === null && !counting" class="btn btn-quiet" type="button" :disabled="deleting" @click="error = ''; loadCount()">重试查询</button>
      <button class="btn btn-danger" type="button" :disabled="count === null || counting || deleting" @click="confirmDelete">
        {{ deleting ? '删除中…' : activeArchiveId ? '移入回收站' : '永久删除' }}
      </button>
    </footer>
  </CenteredDialog>
</template>

<style scoped>
.habit-delete-name { overflow-wrap: anywhere; font-weight: 650; }
</style>
