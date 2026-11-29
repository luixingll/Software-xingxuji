<script setup>
import { onBeforeUnmount, onDeactivated, ref, useId } from 'vue'
import { isNativeApp } from '../../utils/platform.ts'
import { backgroundTimerSupported, clearOngoingTimer, requestTimerNotificationPermission } from '../../utils/nativeNotifications.js'
import { Vibrate, Volume2, X } from 'lucide-vue-next'

const props = defineProps({ feedback: { type: Object, required: true } })
const drawer = ref()
const previewMessage = ref('')
const vibrationMessage = ref('')
const notificationMessage = ref('')
const checkingNotification = ref(false)
const native = isNativeApp()
const canContinue = backgroundTimerSupported()
const id = useId()
const titleId = `reminder-title-${id}`
const volumeId = `reminder-volume-${id}`
const vibrationNoteId = `reminder-vibration-note-${id}`
const soundSwitches = [
  { key: 'focusSound', label: '专注结束提示音' },
  { key: 'restSound', label: '休息结束提示音' },
]
const levels = [
  { label: '轻', volume: 25 },
  { label: '中', volume: 50 },
  { label: '大', volume: 75 },
  { label: '超大', volume: 100 },
]

function open() {
  previewMessage.value = ''
  vibrationMessage.value = ''
  notificationMessage.value = ''
  if (drawer.value && !drawer.value.open) drawer.value.showModal()
}

function previewVibration() {
  const messages = {
    accepted: native ? '已发送系统震动。如果没有震感，请检查手机的系统震动设置。' : '浏览器已接受请求。如果没有震感，请检查手机的系统震动设置。',
    blocked: '浏览器拒绝了震动请求。请退出文件或聊天预览，用安卓 Chrome 等支持震动的浏览器打开。',
    hidden: '页面在后台时无法测试震动，请切回星序集。',
    unsupported: '当前设备/浏览器不支持网页震动。',
  }
  vibrationMessage.value = messages[props.feedback.testVibration()]
}

async function toggleNotification(event) {
  if (!event.target.checked) {
    props.feedback.settings.backgroundAlerts = false
    void clearOngoingTimer()
    notificationMessage.value = ''
    return
  }
  event.target.checked = false
  checkingNotification.value = true
  try {
    const granted = await requestTimerNotificationPermission()
    props.feedback.settings.backgroundAlerts = granted
    notificationMessage.value = granted ? '' : '请在系统设置中允许星序集发送通知。'
  } finally { checkingNotification.value = false }
}

function close() {
  if (drawer.value?.open) drawer.value.close()
}

async function preview() {
  previewMessage.value = ''
  if (props.feedback.settings.volume === 0) {
    previewMessage.value = '当前音量为 0%，调高音量后可试听。'
    return
  }
  try {
    await props.feedback.unlockAudio()
    if (drawer.value?.open && props.feedback.playTone() === false) {
      previewMessage.value = '当前浏览器无法播放提示音。'
    }
  } catch {
    if (drawer.value?.open) previewMessage.value = '当前浏览器无法播放提示音。'
  }
}

onDeactivated(close)
onBeforeUnmount(close)
defineExpose({ open, close })
</script>

<template>
  <Teleport to="body">
    <dialog ref="drawer" class="reminder-drawer" :aria-labelledby="titleId">
      <header class="drawer-header">
        <h2 :id="titleId">提醒设置</h2>
        <button type="button" class="icon-btn" aria-label="关闭提醒设置" autofocus @click="close">
          <X :size="20" />
        </button>
      </header>

      <div class="drawer-body">
        <section class="drawer-section" aria-label="提示音">
          <label v-for="item in soundSwitches" :key="item.key" class="setting-switch">
            <span>{{ item.label }}</span>
            <input v-model="feedback.settings[item.key]" class="switch-input" type="checkbox" role="switch" />
            <span class="switch-track" aria-hidden="true"></span>
          </label>
          <div class="volume-controls">
            <div class="volume-heading">
              <label :for="volumeId">音量</label>
              <output :for="volumeId">{{ feedback.settings.volume }}%</output>
            </div>
            <input :id="volumeId" v-model.number="feedback.settings.volume" class="volume-slider"
              type="range" min="0" max="100" step="1" :aria-valuetext="`${feedback.settings.volume}%`" />
            <div class="volume-presets" role="group" aria-label="音量档位">
              <button v-for="level in levels" :key="level.volume" class="btn btn-quiet" type="button"
                :aria-pressed="feedback.settings.volume === level.volume" @click="feedback.settings.volume = level.volume">
                {{ level.label }}
              </button>
            </div>
          </div>
          <label class="field">
            提示音风格
            <select v-model="feedback.settings.style">
              <option value="bell">柔和钟声</option>
              <option value="tick">清脆滴答</option>
              <option value="triple">三声提示</option>
            </select>
          </label>
          <button class="btn btn-quiet preview-button" type="button" @click="preview">
            <Volume2 :size="16" /> 试听
          </button>
          <p v-if="previewMessage" class="muted setting-help" role="status">{{ previewMessage }}</p>
        </section>

        <section class="drawer-section vibration-section" aria-label="震动">
          <label class="setting-switch" :class="{ 'is-disabled': !feedback.vibrationSupported }">
            <span>手机震动</span>
            <input v-model="feedback.settings.vibrate" class="switch-input" type="checkbox" role="switch"
              :disabled="!feedback.vibrationSupported"
              :aria-describedby="feedback.vibrationSupported ? undefined : vibrationNoteId" />
            <span class="switch-track" aria-hidden="true"></span>
          </label>
          <p v-if="!feedback.vibrationSupported" :id="vibrationNoteId" class="muted setting-help">
            当前设备/浏览器不支持网页震动。安卓手机可尝试用 Chrome 打开网页，避免使用文件或聊天预览。
          </p>
          <label class="field">
            震动强度
            <select v-model="feedback.settings.vibrationStrength" :disabled="!feedback.vibrationSupported">
              <option value="light">轻震一次</option>
              <option value="standard">标准三次</option>
            </select>
          </label>
          <button class="btn btn-quiet preview-button" type="button" :disabled="!feedback.vibrationSupported" @click="previewVibration">
            <Vibrate :size="16" /> 测试震动
          </button>
          <p v-if="vibrationMessage" class="muted setting-help" role="status">{{ vibrationMessage }}</p>
        </section>
        <section v-if="native" class="drawer-section" aria-label="系统通知">
          <label class="setting-switch">
            <span>后台计时</span>
            <input class="switch-input" type="checkbox" role="switch" :checked="canContinue && feedback.settings.backgroundAlerts"
              :disabled="checkingNotification || !canContinue" @change="toggleNotification" />
            <span class="switch-track" aria-hidden="true"></span>
          </label>
          <p v-if="!canContinue" class="muted setting-help">当前系统无法显示常驻计时通知，切到后台时会暂停。</p>
          <p v-else-if="notificationMessage" class="muted setting-help" role="status">{{ notificationMessage }}</p>
        </section>
      </div>

      <footer class="drawer-footer muted">
        提示音走系统媒体音量，请调高媒体音量；iOS 侧边静音拨片不影响提示音。
        <p class="setting-help">在缺少媒体音频会话支持的旧版 iOS 浏览器上，静音时可能听不到提示音。</p>
      </footer>
    </dialog>
  </Teleport>
</template>

<style scoped>
.reminder-drawer {
  position: fixed; inset: 0 0 0 auto; margin: 0; padding: 0; overflow: hidden;
  width: min(100%, 390px); max-width: none; height: 100%; max-height: none;
  height: 100dvh; color: var(--text); background: var(--surface);
  border: 0; border-inline-start: 1px solid var(--line);
  box-shadow: -8px 0 28px #0002;
}
.reminder-drawer[open] { display: flex; flex-direction: column; }
.reminder-drawer::backdrop { background: #18142166; }
.drawer-header, .drawer-header { padding-top: max(15px, var(--sx-safe-top)); }
.drawer-footer { padding: 15px 20px; }
.drawer-header {
  display: flex; flex: none; align-items: center; justify-content: space-between; gap: 12px;
  border-block-end: 1px solid var(--line);
}
.drawer-header h2 { margin: 0; font: 700 1.1rem/1.3 var(--serif); }
.drawer-body { min-height: 0; flex: 1 1 auto; overflow-y: auto; overscroll-behavior: contain; padding: 16px 20px; }
.drawer-section { display: grid; gap: 13px; }
.vibration-section { margin-block-start: 17px; padding-block-start: 17px; border-block-start: 1px solid var(--line); }
.setting-switch {
  position: relative; display: flex; align-items: center; justify-content: space-between; gap: 12px;
  min-height: 33px; color: var(--text); font-weight: 650; font-size: 13px; cursor: pointer;
}
.setting-switch.is-disabled { color: var(--muted); cursor: default; }
.switch-input {
  position: absolute; inline-size: 1px; block-size: 1px; padding: 0;
  overflow: hidden; clip-path: inset(50%); white-space: nowrap;
}
.switch-track {
  position: relative; flex: 0 0 auto; width: 39px; height: 23px; border-radius: 99px;
  border: 1px solid var(--muted); background: var(--surface-alt);
}
.switch-track::after {
  content: ''; position: absolute; inset-block-start: 3px; inset-inline-start: 3px;
  width: 15px; height: 15px; border-radius: 50%; background: var(--muted);
}
.switch-input:checked + .switch-track { background: var(--accent); border-color: var(--accent); }
.switch-input:checked + .switch-track::after { inset-inline-start: 19px; background: var(--surface); }
.switch-input:focus-visible + .switch-track { outline: 2px solid var(--accent); outline-offset: 3px; }
.switch-input:disabled + .switch-track { opacity: .45; }
.volume-controls { display: grid; gap: 6px; }
.volume-heading { display: flex; align-items: center; justify-content: space-between; font-size: 13px; font-weight: 650; }
.volume-heading output { color: var(--accent); font-variant-numeric: tabular-nums; }
.volume-slider { width: 100%; min-height: 24px; margin: 0; accent-color: var(--accent); }
.volume-presets { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.volume-presets .btn { min-height: 31px; padding: 3px 7px; }
.volume-presets [aria-pressed='true'] { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }
.preview-button { justify-self: start; }
.setting-help { margin: 0; font-size: 12px; }
select:disabled { opacity: .58; }
.drawer-footer {
  flex: none; padding-block-end: max(15px, var(--sx-safe-bottom));
  border-block-start: 1px solid var(--line); background: var(--surface-alt); font-size: 12px; line-height: 1.65;
}
</style>
