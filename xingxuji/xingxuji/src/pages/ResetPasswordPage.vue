<script setup>
import { Orbit } from 'lucide-vue-next'
import { onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import RecoveryDialog from '../components/auth/RecoveryDialog.vue'
import { createRecoveryClient, signOut } from '../repository/index.ts'
import { passwordIsValid, takeRecoveryToken } from '../lib/passwordRecovery.js'

const router = useRouter()
const phase = ref('loading')
const password = ref('')
const confirmation = ref('')
const error = ref('')
const busy = ref(false)
const recover = ref(false)
const passwordChanged = ref(false)
let client, timer, disposed = false
let sessionsRevoked = false

onMounted(async () => {
  try {
    const token = takeRecoveryToken()
    if (!token) { phase.value = 'expired'; return }
    client = createRecoveryClient()
    const { data, error: verificationError } = await client.auth.verifyOtp({ token_hash: token, type: 'recovery' })
    if (!disposed) phase.value = verificationError || !data.session ? 'expired' : 'ready'
  } catch { if (!disposed) phase.value = 'expired' }
})
onUnmounted(() => { disposed = true; clearTimeout(timer) })

async function submit() {
  if (busy.value || phase.value !== 'ready') return
  error.value = ''
  if (!passwordChanged.value && !passwordIsValid(password.value)) {
    error.value = '密码至少 8 位，需包含字母和数字。'
    return
  }
  if (!passwordChanged.value && password.value !== confirmation.value) {
    error.value = '两次输入的密码不一致。'
    return
  }
  busy.value = true
  try {
    if (!passwordChanged.value) {
      const { error: updateError } = await client.auth.updateUser({ password: password.value })
      if (updateError) throw updateError
      passwordChanged.value = true
      password.value = ''
      confirmation.value = ''
    }
    if (!sessionsRevoked) {
      const { error: logoutError } = await client.auth.signOut({ scope: 'global' })
      if (logoutError) throw logoutError
      sessionsRevoked = true
    }
    await signOut()
    phase.value = 'done'
    timer = setTimeout(() => router.replace({ name: 'login' }), 3000)
  } catch (cause) {
    if (!passwordChanged.value && ['session_not_found','refresh_token_not_found','bad_jwt'].includes(cause.code)) {
      phase.value = 'expired'
    } else {
      error.value = passwordChanged.value ? '密码已更新，请重试结束旧会话。' : '暂时无法重置密码，请稍后重试。'
    }
  } finally { busy.value = false }
}
</script>

<template>
  <main class="login-screen">
    <div class="login-card auth-stack">
      <h1 class="login-brand"><Orbit :size="24" aria-hidden="true" /> 星序集</h1>
      <p v-if="phase === 'loading'" role="status">正在验证重置链接…</p>
      <template v-else-if="phase === 'expired'">
        <p class="status-error" role="alert">重置链接已失效</p>
        <button type="button" class="btn btn-primary" @click="recover = true">重新发送</button>
      </template>
      <p v-else-if="phase === 'done'" class="status-success" role="status">密码已重置</p>
      <form v-else class="auth-stack" aria-label="重置密码" @submit.prevent="submit">
        <template v-if="!passwordChanged">
          <label class="field">新密码
            <input v-model="password" type="password" autocomplete="new-password" minlength="8" required />
          </label>
          <label class="field">确认密码
            <input v-model="confirmation" type="password" autocomplete="new-password" minlength="8" required />
          </label>
        </template>
        <p v-if="error" class="status-error" role="alert">{{ error }}</p>
        <button type="submit" class="btn btn-primary" :disabled="busy">
          {{ busy ? '正在处理…' : passwordChanged ? '结束旧会话' : '重置密码' }}
        </button>
      </form>
    </div>
    <RecoveryDialog v-if="recover" @close="recover = false" />
  </main>
</template>
