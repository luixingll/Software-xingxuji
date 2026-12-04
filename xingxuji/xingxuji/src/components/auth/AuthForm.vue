<script setup>
import { Orbit } from 'lucide-vue-next'
import { defineAsyncComponent, ref } from 'vue'
import { useRouter } from 'vue-router'
import { authenticate, cloudAuthAvailable } from '../../lib/supabase.js'
import { passwordIsValid } from '../../lib/passwordRecovery.js'

const RecoveryDialog = defineAsyncComponent(() => import('./RecoveryDialog.vue'))

const emit = defineEmits(['signed-in'])
const props = defineProps({ stayOnPage: Boolean, loginLabel: { type: String, default: '登录' } })
const router = useRouter()
const register = ref(false)
const recover = ref(false)
const email = ref('')
const password = ref('')
const busy = ref(false)
const message = ref('')
const error = ref('')

function switchMode() {
  register.value = !register.value
  password.value = ''
  message.value = ''
  error.value = ''
}

async function submit() {
  if (busy.value || !cloudAuthAvailable) return
  error.value = ''
  message.value = ''
  if (register.value && !passwordIsValid(password.value)) {
    error.value = '密码至少 8 位，需包含字母和数字。'
    return
  }
  busy.value = true
  try {
    const result = await authenticate({ email: email.value, password: password.value, register: register.value })
    if (result.awaitingConfirmation) {
      switchMode()
      message.value = '请打开邮箱中的确认链接，验证后即可登录。'
    } else {
      if (!props.stayOnPage) await router.replace('/home')
      emit('signed-in')
    }
  } catch {
    error.value = register.value ? '暂时无法注册账号，请稍后重试。' : '邮箱或密码错误'
  } finally { busy.value = false }
}
</script>

<template>
  <div class="auth-stack login-form">
    <h1 class="login-brand"><Orbit :size="24" aria-hidden="true" /> 星序集</h1>
    <form class="auth-stack" :aria-label="register ? '注册账号' : '登录'" @submit.prevent="submit">
      <label class="field">邮箱
        <input v-model="email" type="email" inputmode="email" autocomplete="email" placeholder="name@example.com" maxlength="254" required />
      </label>
      <label class="field">密码
        <input v-model="password" type="password" :autocomplete="register ? 'new-password' : 'current-password'"
          :minlength="register ? 8 : undefined" placeholder="输入密码" required />
      </label>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
      <p v-if="message" class="status-success" role="status">{{ message }}</p>
      <p v-if="!cloudAuthAvailable" class="status-error" role="status">云端账号暂不可用。</p>
      <button type="submit" class="btn btn-primary login-submit" :disabled="busy || !cloudAuthAvailable">
        {{ busy ? '正在处理…' : register ? '注册账号' : loginLabel }}
      </button>
    </form>
    <div class="login-switch">
      <button type="button" class="text-button" :disabled="busy" @click="switchMode">{{ register ? '返回登录' : '注册账号' }}</button>
      <button type="button" class="text-button" :disabled="busy || !cloudAuthAvailable" @click="recover = true">忘记密码</button>
    </div>
    <RecoveryDialog v-if="recover" :initial-email="email" @close="recover = false" />
  </div>
</template>
