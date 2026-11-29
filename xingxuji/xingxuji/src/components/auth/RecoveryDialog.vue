<script setup>
import { onMounted, onUnmounted, ref } from 'vue'
import { isNativeApp } from '../../utils/platform.ts'
import { openWebAccountFromApp, recoveryMessage, requestRecovery } from '../../lib/passwordRecovery.js'

const props = defineProps({ initialEmail: { type: String, default: '' } })
const native = isNativeApp()
const emit = defineEmits(['close'])
const dialog = ref(null)
const email = ref(props.initialEmail)
const status = ref('')
const error = ref('')
const busy = ref(false)
const seconds = ref(0)
const cooldownKey = 'xingxuji:recovery-cooldown'
let deadline = 0
let timer

function tick() { seconds.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) }
onMounted(() => {
  try { deadline = Number(sessionStorage.getItem(cooldownKey)) || 0 } catch {}
  tick()
  timer = setInterval(tick, 1000)
  dialog.value.showModal()
})
onUnmounted(() => clearInterval(timer))

async function openWebAccount() {
  try { await openWebAccountFromApp() }
  catch { error.value = '暂时无法打开网页版。请从邮件中打开重置链接。' }
}

async function submit() {
  if (busy.value || seconds.value) return
  busy.value = true
  error.value = ''
  status.value = ''
  try {
    const waitSeconds = await requestRecovery(email.value)
    deadline = Date.now() + waitSeconds * 1000
    try { sessionStorage.setItem(cooldownKey, String(deadline)) } catch {}
    tick()
    status.value = recoveryMessage
  } catch {
    error.value = '暂时无法发送，请稍后重试。'
  } finally { busy.value = false }
}
</script>

<template>
  <dialog ref="dialog" class="login-card auth-dialog" aria-label="找回密码" @cancel.prevent="!busy && emit('close')">
    <form class="auth-stack" @submit.prevent="submit">
      <h2>找回密码</h2>
      <label class="field">邮箱
        <input v-model="email" type="email" autocomplete="email" inputmode="email" maxlength="254" required autofocus />
      </label>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <p v-if="status" class="status-success" role="status">{{ status }}</p>
      <div v-if="native && status">
        <p class="muted">请在系统浏览器中打开邮件里的重置链接。</p>
        <button type="button" class="btn btn-quiet" @click="openWebAccount">打开网页版</button>
      </div>
      <div class="auth-actions">
        <button type="button" class="btn btn-quiet" :disabled="busy" @click="emit('close')">取消</button>
        <button type="submit" class="btn btn-primary" :disabled="busy || seconds > 0">
          {{ busy ? '正在发送…' : seconds ? seconds + ' 秒后可再发送' : '发送重置链接' }}
        </button>
      </div>
    </form>
  </dialog>
</template>
