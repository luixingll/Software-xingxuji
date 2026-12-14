<script setup>
import { computed, ref } from 'vue'
import { Fingerprint, LockKeyhole, ShieldCheck } from 'lucide-vue-next'
import { androidBiometric, configured, preparePin, privacy, unlockFingerprint, verify } from '../../lib/privacy.js'

const props = defineProps({ change:Boolean, title:String })
const emit = defineEmits(['done'])
const pin = ref(''), confirm = ref(''), code = ref(''), pending = ref(null)
const recovering = ref(false), busy = ref(false), error = ref('')
const setup = computed(() => !configured.value || props.change || recovering.value)
function clear() {
  pin.value = confirm.value = code.value = error.value = ''
  pending.value = null
}
async function run(operation) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    await operation()
    if (!pending.value) emit('done')
  } catch (e) {
    error.value = e.message || '验证失败，请重试。'
    pin.value = confirm.value = ''
  } finally { busy.value = false }
}
async function submit() {
  if (pending.value) {
    pending.value.confirm()
    clear()
  } else if (!setup.value) {
    await verify(pin.value)
    clear()
  } else {
    if (pin.value !== confirm.value) throw Error('两次密码不一致，请重新输入。')
    const next = await preparePin(pin.value, code.value)
    clear()
    pending.value = next
  }
}
</script>

<template>
  <section class="panel settings-panel privacy-gate grid" aria-label="隐私验证">
    <h2 class="flex gap-2 items-center"><LockKeyhole :size="19" />{{ title || '隐私验证' }}</h2>
    <p v-if="privacy.unavailable" role="alert">无法读取隐私设置，已暂停访问。请检查本机存储权限。</p>
    <form v-else class="grid gap-3" @submit.prevent="run(submit)">
      <template v-if="pending">
        <h3 class="flex gap-2 items-center"><ShieldCheck :size="18" />请保存恢复码</h3>
        <p class="muted">忘记密码时，用它验证并重设密码。请长按复制到安全位置，离开后无法再次查看。</p>
        <code class="recovery">{{ pending.code }}</code>
        <button type="submit" :disabled="busy" class="btn btn-primary">已保存恢复码，完成设置</button>
        <button type="button" class="btn btn-quiet" @click="clear">返回</button>
      </template>
      <template v-else>
        <p v-if="!configured" class="muted">首次使用，请为本机当前档案设置四位数密码。受保护的模块共用此密码。</p>
        <p v-else-if="setup" class="muted">重设后旧恢复码失效，指纹解锁需重新开启。</p>
        <label v-if="recovering" class="field">恢复码
          <input v-model.trim="code" type="password" required autocomplete="off" placeholder="输入设置密码时保存的恢复码" />
        </label>
        <label class="field">{{ setup ? '设置四位数密码' : '四位数密码' }}
          <input v-model="pin" type="password" inputmode="numeric" minlength="4" maxlength="4" pattern="[0-9]{4}" required autocomplete="off" placeholder="请输入 4 位数字" />
        </label>
        <label v-if="setup" class="field">确认密码
          <input v-model="confirm" type="password" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" required autocomplete="off" placeholder="再输入一次" />
        </label>
        <button class="btn btn-primary" type="submit" :disabled="busy">{{ busy ? '正在验证…' : setup ? recovering ? '验证并重设密码' : '下一步' : '解锁' }}</button>
        <button v-if="!setup && privacy.fingerprint && androidBiometric" class="btn btn-quiet" type="button" :disabled="busy" @click="run(unlockFingerprint)">
          <Fingerprint :size="18" />指纹解锁
        </button>
        <button v-if="configured && !change" class="text-button justify-self-center" type="button" :disabled="busy"
          @click="clear(); recovering = !recovering">{{ recovering ? '返回密码解锁' : '忘记密码' }}</button>
      </template>
      <p v-if="error" class="status-error" role="alert">{{ error }}</p>
    </form>
  </section>
</template>
<style scoped>
.privacy-gate { width:100%; max-width:32rem; min-width:0; margin-inline:auto; gap:1rem; }
.privacy-gate form { min-width:0; }
.recovery { user-select:all; -webkit-user-select:all; font-size:1.05rem; overflow-wrap:anywhere; padding:.85rem; background:var(--surface-alt); border-radius:.75rem; line-height:1.7; }
</style>
