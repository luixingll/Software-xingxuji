<script setup>
import { nextTick, onMounted, ref } from 'vue'
import { X } from 'lucide-vue-next'
import { requestPasswordCode, updateAccount } from '../../repository/index.ts'

const emit = defineEmits(['close','saved'])
const dialog = ref(null)
const confirmation = ref(null)
const password = ref('')
const repeated = ref('')
const current = ref('')
const nonce = ref('')
const confirmStep = ref(false)
const needsCode = ref(false)
const needsCurrent = ref(false)
const busy = ref(false)
const error = ref('')
const notice = ref('')
onMounted(() => dialog.value.showModal())

function close() {
  if (busy.value) return
  password.value = ''
  repeated.value = ''
  current.value = ''
  nonce.value = ''
  emit('close')
}

async function sendCode() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  notice.value = ''
  try {
    await requestPasswordCode()
    notice.value = '验证邮件已发送，请查看账户邮箱。'
  } catch (cause) { error.value = `无法发送验证码。 ${cause.message}` }
  finally { busy.value = false }
}

async function submit() {
  error.value = ''
  if (password.value.length < 8) { error.value = '新密码至少需要 8 个字符。'; return }
  if (password.value !== repeated.value) { error.value = '两次输入的新密码不一致。'; return }
  if (!confirmStep.value) {
    confirmStep.value = true
    await nextTick()
    confirmation.value?.focus()
    return
  }
  if (needsCode.value && !nonce.value.trim()) { error.value = '请输入邮箱验证码。'; return }
  if (needsCurrent.value && !current.value) { error.value = '请输入当前密码。'; return }
  busy.value = true
  try {
    await updateAccount({ password: password.value, ...(needsCode.value ? { nonce: nonce.value.trim() } : {}),
      ...(needsCurrent.value ? { current_password: current.value } : {}) })
    password.value = ''
    repeated.value = ''
    current.value = ''
    nonce.value = ''
    emit('saved')
  } catch (cause) {
    if (['reauthentication_needed','reauthentication_not_valid'].includes(cause.code)) {
      needsCode.value = true
      error.value = cause.code === 'reauthentication_not_valid' ? '验证码无效或已过期，请重新发送。' : '请先通过账户邮箱完成验证。'
    } else if (cause.code === 'current_password_required' || /current password/i.test(cause.message ?? '') || needsCurrent.value && cause.code === 'invalid_credentials') {
      needsCurrent.value = true
      error.value = current.value ? '当前密码验证未通过，请重新输入。' : '请先输入当前密码以确认账号。'
    } else if (cause.code === 'same_password') error.value = '请选择与原密码不同的新密码。'
    else if (cause.code === 'weak_password') error.value = `请使用更强的密码。 ${cause.message}`
    else error.value = `无法修改密码。 ${cause.message}`
  } finally { busy.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="panel profile-dialog" aria-labelledby="profile-password-title" @cancel.prevent="close">
    <form class="grid gap-3" @submit.prevent="submit">
      <header class="profile-dialog-heading">
        <h2 id="profile-password-title">修改密码</h2>
        <button class="btn btn-quiet profile-touch" type="button" aria-label="关闭修改密码" :disabled="busy" @click="close"><X :size="18" /></button>
      </header>
      <template v-if="!confirmStep">
        <label class="field">新密码<input v-model="password" type="password" autocomplete="new-password" minlength="8" required autofocus /></label>
        <label class="field">再次输入新密码<input v-model="repeated" type="password" autocomplete="new-password" minlength="8" required /></label>
      </template>
      <p v-else>确认将新密码用于当前账号？</p>
      <label v-if="confirmStep && needsCurrent" class="field">当前密码
        <input v-model="current" type="password" autocomplete="current-password" required />
      </label>
      <div v-if="confirmStep && needsCode" class="grid gap-2">
        <label class="field">邮箱验证码<input v-model="nonce" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="16" required /></label>
        <button class="btn btn-quiet profile-touch justify-self-start" type="button" :disabled="busy" @click="sendCode">发送验证码</button>
      </div>
      <p v-if="notice" class="muted" role="status">{{ notice }}</p>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <footer class="flex flex-wrap gap-2 justify-end">
        <button class="btn btn-quiet profile-touch" type="button" :disabled="busy" @click="confirmStep ? confirmStep = false : close()">{{ confirmStep ? '返回修改' : '取消' }}</button>
        <button ref="confirmation" class="btn btn-primary profile-touch" type="submit" :disabled="busy">
          {{ busy ? '正在处理…' : confirmStep ? '确认修改' : '下一步' }}
        </button>
      </footer>
    </form>
  </dialog>
</template>
