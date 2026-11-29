<script setup>
import { computed, ref } from 'vue'
import { saveEntry } from '../../repository/index.ts'
import CenteredDialog from '../CenteredDialog.vue'
import { checkinLabel } from './presentation.js'

const props = defineProps({
  entry: { type: Object, required: true },
})
const emit = defineEmits(['close', 'saved'])
const notes = ref(props.entry.notes ?? '')
const description = computed(() => checkinLabel(props.entry))
const error = ref('')
const pending = ref(false)

async function update() {
  if (pending.value) return
  pending.value = true
  error.value = ''
  try {
    await saveEntry({ id: props.entry.id, kind: 'checkin', notes: notes.value.trim() })
    emit('saved')
  } catch (failure) {
    error.value = failure.message
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <CenteredDialog title="编辑打卡备注" :busy="pending" @close="emit('close')">
    <p class="checkin-date muted">{{ entry.title }} · {{ entry.record_date }}<template v-if="description"> · {{ description }}</template></p>
    <form @submit.prevent="update">
      <label class="field">
        {{ entry.record_date }} 的备注
        <textarea v-model="notes" maxlength="200" rows="4" placeholder="打卡备注（选填）" autofocus :disabled="pending"></textarea>
      </label>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <footer class="centered-dialog-actions">
        <button class="btn btn-quiet" type="button" :disabled="pending" @click="emit('close')">取消</button>
        <button class="btn btn-primary" type="submit" :disabled="pending">{{ pending ? '保存中…' : '保存备注' }}</button>
      </footer>
    </form>
  </CenteredDialog>
</template>

<style scoped>
.checkin-date { overflow-wrap: anywhere; }
</style>
