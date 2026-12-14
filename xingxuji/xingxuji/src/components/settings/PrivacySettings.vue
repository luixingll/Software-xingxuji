<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { ShieldCheck, LockKeyhole, Fingerprint, NotebookPen, Sparkles } from 'lucide-vue-next'
import PrivacyGate from './PrivacyGate.vue'
import { privacy, unlocked, configured, androidBiometric, fingerprintAvailable, changePrivacy, durations, lock } from '../../lib/privacy.js'

const modules = [['diary','朝夕簿',NotebookPen],['wish','星愿罐',Sparkles]]
const available = ref(false), changing = ref(false), busy = ref(false), error = ref('')
const disabled = computed(() => busy.value || privacy.value.unavailable || (configured.value && !unlocked.value))
onMounted(async () => { available.value = await fingerprintAvailable() })
watch(unlocked, () => { changing.value = false; error.value = '' })
async function update(field,value) {
  error.value = ''
  busy.value = true
  try { await changePrivacy(field,value) }
  catch (e) { error.value = e.message }
  finally { busy.value = false }
}
</script>
<template>
  <div class="privacy-settings grid gap-4">
    <section class="panel settings-panel grid">
      <h2 class="flex items-center gap-2"><ShieldCheck :size="19" />受保护模块</h2>
      <p class="muted">锁定时，搜索和星图会隐藏受保护的记录。设置仅在本机当前档案生效。</p>
      <div v-for="[key,name,icon] in modules" :key="key" class="privacy-row">
        <span class="flex items-center gap-2"><component :is="icon" :size="18" />{{ name }}</span>
        <button type="button" class="privacy-toggle" role="switch" :aria-label="'保护'+name" :aria-checked="privacy[key]" :disabled="disabled" @click="update(key,!privacy[key])"></button>
      </div>
      <h3>无操作后自动上锁</h3>
      <div class="privacy-options" role="group" aria-label="自动上锁">
        <button v-for="[seconds,text] in durations" :key="seconds" type="button" class="btn"
          :class="privacy.seconds===seconds ? 'btn-primary' : 'btn-quiet'" :disabled="disabled" :aria-pressed="privacy.seconds===seconds"
          @click="update('seconds',seconds)">{{ text }}</button>
      </div>
      <p v-if="disabled && !busy && configured" class="muted">请先解锁，再修改隐私设置。</p>
      <p v-if="!configured && (privacy.diary || privacy.wish)" class="muted">请在下方设置密码，完成保护。</p>
    </section>
    <PrivacyGate v-if="!unlocked || changing" :key="changing ? 'change' : 'verify'"
      :title="changing ? '修改密码' : configured ? '解锁隐私设置' : '设置隐私密码'" :change="changing" @done="changing = false" />
    <button v-if="changing" type="button" class="btn btn-quiet" @click="changing=false">取消修改</button>
    <section v-if="configured && unlocked && !changing" class="panel settings-panel grid">
      <h2 class="flex items-center gap-2"><LockKeyhole :size="18" />解锁方式</h2>
      <p>四位数密码已设置</p>
      <div v-if="androidBiometric" class="privacy-row">
        <span class="flex gap-2 items-center"><Fingerprint :size="18" />指纹解锁</span>
        <button type="button" class="privacy-toggle" role="switch" aria-label="指纹解锁" :aria-checked="privacy.fingerprint"
          :disabled="disabled || (!available && !privacy.fingerprint)" @click="update('fingerprint',!privacy.fingerprint)"></button>
      </div>
      <p class="muted">{{ androidBiometric && available ? '由系统验证已录入的指纹或其他受支持的生物特征。' : '当前设备使用四位数密码解锁。' }}</p>
      <div class="flex flex-wrap gap-2">
        <button class="btn btn-quiet" type="button" @click="changing=true">修改密码</button>
        <button class="btn btn-primary" type="button" @click="lock">立即上锁</button>
      </div>
    </section>
    <p v-if="error" role="alert" class="status-error">{{ error }}</p>
    <section class="panel settings-panel grid">
      <h2>允许出现在今日动态</h2>
      <p class="muted">开启后，首页只显示写日记或许愿的提示，不展示标题和正文。</p>
      <div v-for="[key,name,icon] in modules" :key="key" class="privacy-row">
        <span class="flex items-center gap-2"><component :is="icon" :size="18" />{{ name }}</span>
        <button type="button" class="privacy-toggle" role="switch" :aria-label="name+'允许出现在今日动态'" :aria-checked="privacy[key+'Feed']"
          :disabled="disabled" @click="update(key+'Feed',!privacy[key+'Feed'])"></button>
      </div>
    </section>
  </div>
</template>
<style scoped>
.privacy-settings, .privacy-settings > section { min-width:0; }
.privacy-row { display:flex; align-items:center; justify-content:space-between; gap:.75rem; min-height:44px; }
.privacy-options { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:.45rem; }
.privacy-options .btn { padding-inline:.25rem; }
.privacy-toggle { flex:none; position:relative; width:48px; height:44px; }
.privacy-toggle::before,.privacy-toggle::after { content:''; position:absolute; border-radius:99px; }
.privacy-toggle::before { inset:9px 1px; background:var(--muted); opacity:.4; }
.privacy-toggle::after { top:12px; left:4px; width:20px; height:20px; background:var(--text); transition:transform .18s; }
.privacy-toggle[aria-checked=true]::before { background:var(--accent); opacity:1; }
.privacy-toggle[aria-checked=true]::after { background:var(--surface); transform:translateX(20px); }
.privacy-toggle:disabled { opacity:.65; }
</style>
