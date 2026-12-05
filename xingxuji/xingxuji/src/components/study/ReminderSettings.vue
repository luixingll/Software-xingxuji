<script setup>
import { onDeactivated, ref, useId, watch } from 'vue'
import { isNativeApp } from '../../utils/platform.ts'
import { backgroundTimerSupported, clearOngoingTimer, requestTimerNotificationPermission } from '../../utils/nativeNotifications.js'
import { Bell, Vibrate, Volume2 } from 'lucide-vue-next'
import EditSheet from '../EditSheet.vue'

const props = defineProps({ feedback: { type: Object, required: true } })
const opened = ref(false)
const previewMessage = ref('')
const vibrationMessage = ref('')
const notificationMessage = ref('')
const checkingNotification = ref(false)
const native = isNativeApp()
const canContinue = backgroundTimerSupported()
const id = useId()
const volumeId = `reminder-volume-${id}`
const vibrationNoteId = `reminder-vibration-note-${id}`
const soundSwitches = [
  { key: 'focusSound', label: '专注结束提示音' },
  { key: 'restSound', label: '休息结束提示音' },
]
const levels = [
  { label: '静音', volume: 0 },
  { label: '轻', volume: 25 },
  { label: '中', volume: 50 },
  { label: '大', volume: 75 },
]

watch(() => props.feedback.settings.volume, () => { previewMessage.value = '' })

function open() {
  previewMessage.value = ''
  vibrationMessage.value = ''
  notificationMessage.value = ''
  opened.value = true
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
  opened.value = false
}

async function preview() {
  previewMessage.value = ''
  if (props.feedback.settings.volume === 0) {
    previewMessage.value = '当前音量为 0%，调高音量后可试听。'
    return
  }
  try {
    await props.feedback.unlockAudio()
    if (opened.value && props.feedback.playTone() === false) {
      previewMessage.value = '当前浏览器无法播放提示音。'
    }
  } catch {
    if (opened.value) previewMessage.value = '当前浏览器无法播放提示音。'
  }
}

onDeactivated(close)
defineExpose({ open, close })
</script>

<template>
  <Teleport to="body">
    <EditSheet v-if="opened" title="提醒设置" caption="时光小屋" :icon="Bell" @close="close" @submit="close">
        <fieldset class="edit-sheet-section">
          <legend>提示音</legend>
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
            <Volume2 :size="16" aria-hidden="true" /> 试听
          </button>
          <p v-if="previewMessage" class="muted setting-help" role="status">{{ previewMessage }}</p>
        </fieldset>

        <fieldset class="edit-sheet-section">
          <legend>震动</legend>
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
            <Vibrate :size="16" aria-hidden="true" /> 测试震动
          </button>
          <p v-if="vibrationMessage" class="muted setting-help" role="status">{{ vibrationMessage }}</p>
        </fieldset>
        <fieldset v-if="native" class="edit-sheet-section">
          <legend>系统通知</legend>
          <label class="setting-switch">
            <span>后台计时</span>
            <input class="switch-input" type="checkbox" role="switch" :checked="canContinue && feedback.settings.backgroundAlerts"
              :disabled="checkingNotification || !canContinue" @change="toggleNotification" />
            <span class="switch-track" aria-hidden="true"></span>
          </label>
          <p v-if="!canContinue" class="muted setting-help">当前系统无法显示常驻计时通知，切到后台时会暂停。</p>
          <p v-else-if="notificationMessage" class="muted setting-help" role="status">{{ notificationMessage }}</p>
        </fieldset>
        <p class="muted setting-help">提示音使用系统媒体音量。部分旧版 iOS 浏览器开启系统静音时，可能听不到提示音。</p>
        <template #actions>
          <button class="btn btn-primary" type="submit">完成</button>
        </template>
    </EditSheet>
  </Teleport>
</template>

<style scoped>
.setting-switch {
  position: relative; display: flex; align-items: center; justify-content: space-between; gap: 12px;
  min-height: 44px; color: var(--text); font-weight: 650; font-size: 13px; cursor: pointer;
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
.volume-presets .btn { min-height: 44px; padding: 4px; white-space:nowrap; }
.volume-presets [aria-pressed='true'] { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }
.preview-button { justify-self: start; }
.setting-help { margin: 0; font-size: 12px; }
select:disabled { opacity: .58; }
</style>
