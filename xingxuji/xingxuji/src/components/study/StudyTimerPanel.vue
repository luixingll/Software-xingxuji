<script setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { Bell, Minimize2, Moon, Pause, Play, RotateCcw, Square, Sun } from 'lucide-vue-next'
import { minutesToSeconds } from '../../lib/dates.js'
import { formatAccountDuration } from '../../repository/index.ts'
import { formatDuration } from '../../utils/format.js'
import { LONG_FOCUS_MS, LONG_FOCUS_NOTICE } from './useStudyTimer.js'

const props = defineProps({
  timer: { type: Object, required: true },
  notice: { type: String, default: '' },
})
const emit = defineEmits(['open-feedback'])
const {
  mode, state, phase, focusMinutes, countdownMinutes, restMinutes, autoRest, label, progress,
  validationError, pendingDecision, elapsedSeconds, start, pause, reset,
  requestMode, requestFinish, resolveDecision, startRest, returnToFocus,
} = props.timer

const presets = [5, 15, 30, 45, 60, 90]
const task = props.timer.taskDraft.value
const theme = inject('xingxuji-theme', null)
const darkTheme = computed(() => theme?.theme.value === 'dark')
const pure = ref(false)
const showPureFields = ref(false)
const pureDialog = ref()
const decisionDialog = ref()
const customInput = ref()
const customOpen = ref(false)
const id = useId()
const timerTitle = `study-timer-${id}`
const pureTarget = `study-pure-${id}`
const decisionTitle = `study-decision-title-${id}`
const decisionCopy = `study-decision-copy-${id}`
const timing = computed(() => state.value === 'running' || state.value === 'paused')
const showCustom = computed(() => customOpen.value || !presets.includes(countdownMinutes.value))
const showSettings = computed(() => !pure.value || (!timing.value && showPureFields.value))
const currentNotice = computed(() =>
  mode.value === 'countup' && timing.value && elapsedSeconds.value * 1000 >= LONG_FOCUS_MS ? LONG_FOCUS_NOTICE : props.notice)
const captions = {
  finish: { title: '结束专注', message: '保存本次专注，或放弃这条记录。' },
  switch: { title: '切换计时模式', message: '当前计时将保存并结束，是否切换？' },
}
const decision = computed(() => pendingDecision.value ? captions[pendingDecision.value.kind] : null)
const decisionDuration = computed(() => formatAccountDuration(pendingDecision.value?.seconds))

function closePure() {
  pure.value = false
  if (pureDialog.value?.open) pureDialog.value.close()
}

async function openPure() {
  pure.value = true
  showPureFields.value = !timing.value && phase.value === 'focus' && !task.title.trim()
  await nextTick()
  if (pure.value && !pureDialog.value?.open) pureDialog.value?.showModal()
}

function startTimer() {
  start(task)
  if (pure.value && validationError.value) showPureFields.value = true
}

function focusTask(entry) {
  document.getElementById(timerTitle)?.scrollIntoView({ block: 'start' })
  if (timing.value || pendingDecision.value) return false
  returnToFocus()
  Object.assign(task, { id: entry.id, title: entry.title, subject: entry.subject ?? '', notes: '' })
  startTimer()
  return true
}

function selectPreset(minutes) {
  customOpen.value = false
  countdownMinutes.value = minutes
}

async function customize() {
  customOpen.value = true
  await nextTick()
  customInput.value?.focus()
}

function closeDecision() {
  if (decisionDialog.value?.open) decisionDialog.value.close()
}

function cancelDecision() {
  resolveDecision('cancel')
}

watch(pendingDecision, pending => {
  if (pending && decisionDialog.value && !decisionDialog.value.open) {
    decisionDialog.value.showModal()
  } else if (!pending) {
    closeDecision()
  }
}, { flush: 'post' })
watch(mode, () => { customOpen.value = false })

onBeforeUnmount(() => {
  closeDecision()
  closePure()
})

defineExpose({ openPure, closePure, focusTask })
</script>

<template>
  <div class="timer-spot">
    <Teleport to="body">
      <dialog :id="pureTarget" ref="pureDialog" class="pure-dialog" :aria-labelledby="timerTitle" @close="closePure"></dialog>
      <dialog ref="decisionDialog" class="decision-dialog panel" :aria-labelledby="decisionTitle"
        :aria-describedby="decisionCopy" @cancel.prevent="cancelDecision">
        <template v-if="decision">
          <h2 :id="decisionTitle">{{ decision.title }}</h2>
          <p :id="decisionCopy" class="muted tabular-nums">{{ decision.message }}</p>
          <p class="decision-duration">本次时长<strong class="tabular-nums">{{ decisionDuration }}</strong></p>
          <div v-if="pendingDecision.kind === 'finish'" class="decision-actions">
            <button type="button" class="btn btn-quiet" autofocus @click="resolveDecision('cancel')">返回计时</button>
            <button type="button" class="btn btn-quiet" @click="resolveDecision('discard')">放弃</button>
            <button type="button" class="btn btn-primary" @click="resolveDecision('save')">保存</button>
          </div>
          <div v-else-if="pendingDecision.kind === 'switch'" class="decision-actions">
            <button type="button" class="btn btn-quiet" autofocus @click="resolveDecision('cancel')">继续当前计时</button>
            <button type="button" class="btn btn-primary" @click="resolveDecision('save')">确认切换</button>
          </div>
          <div v-else class="decision-actions">
            <button type="button" class="btn btn-quiet" autofocus @click="resolveDecision('exclude')">剔除这段时间</button>
            <button type="button" class="btn btn-primary" @click="resolveDecision('include')">计入专注</button>
          </div>
        </template>
      </dialog>
    </Teleport>

    <Teleport :to="'#' + pureTarget" :disabled="!pure">
      <section class="panel timer-panel" :aria-labelledby="timerTitle">
        <header class="timer-heading">
          <h2 :id="timerTitle">专注计时器</h2>
          <div class="pure-toolbar">
            <button class="btn btn-quiet" type="button" aria-haspopup="dialog" @click="emit('open-feedback')">
              <Bell :size="16" /> 提醒设置
            </button>
            <button v-if="pure && theme" class="btn btn-quiet" type="button"
              :aria-label="darkTheme ? '切换为护眼浅色' : '切换为深空深色'" @click="theme.toggleTheme">
              <Sun v-if="darkTheme" :size="17" /><Moon v-else :size="17" />
            </button>
            <button v-if="pure" class="btn btn-quiet" type="button" aria-label="退出纯净模式" @click="closePure">
              <Minimize2 :size="17" /><span>退出纯净模式</span>
            </button>
          </div>
        </header>

        <div class="timer-tabs" aria-label="计时模式" role="group">
          <button type="button" :aria-pressed="mode === 'pomodoro'" @click="requestMode('pomodoro')">番茄时钟</button>
          <button type="button" :aria-pressed="mode === 'countup'" @click="requestMode('countup')">正计时</button>
          <button type="button" :aria-pressed="mode === 'countdown'" @click="requestMode('countdown')">倒计时</button>
        </div>

        <div class="timer-content" :class="{ 'with-settings': showSettings }">
          <div class="timer-display">
            <div class="timer-ring" :style="{ '--progress': progress * 360 + 'deg' }">
              <div class="timer-dial">
                <span class="timer-value" role="timer" aria-live="off">{{ label }}</span>
                <span class="timer-phase">{{ state === 'paused' ? '已暂停' : state === 'finished' ? '已结束' : phase === 'rest' ? '休息时间' : '专注时间' }}</span>
              </div>
            </div>
            <div class="timer-actions">
              <button v-if="state === 'running'" class="btn btn-primary" type="button" @click="pause">
                <Pause :size="16" /> 暂停
              </button>
              <button v-else-if="state !== 'finished'" class="btn btn-primary" type="button" @click="startTimer">
                <Play :size="16" /> {{ state === 'paused' ? '继续' : phase === 'rest' ? '开始休息' : '开始专注' }}
              </button>
              <template v-else>
                <button v-if="mode !== 'countup' && phase === 'focus'" class="btn btn-primary" type="button" @click="startRest">
                  <Play :size="16" /> 开始休息
                </button>
                <button :class="['btn', mode !== 'countup' && phase === 'focus' ? 'btn-quiet' : 'btn-primary']"
                  type="button" @click="returnToFocus">准备下一轮</button>
              </template>
              <button v-if="mode === 'countup' && timing" class="btn btn-quiet" type="button" @click="requestFinish">
                <Square :size="14" /> 结束并保存
              </button>
              <button v-if="mode !== 'countup' && timing" class="btn btn-quiet" type="button" aria-label="重置计时" title="重置计时" @click="reset">
                <RotateCcw :size="17" />
              </button>
              <button v-if="mode !== 'countup' && phase === 'rest' && timing" class="btn btn-quiet" type="button" @click="returnToFocus">结束休息</button>
            </div>
            <button v-if="pure && !timing" class="btn btn-quiet" type="button" :aria-expanded="showPureFields" @click="showPureFields = !showPureFields">
              {{ showPureFields ? '收起设置' : '计时设置' }}
            </button>
          </div>

          <div v-if="showSettings" class="timer-config">
            <div v-if="mode !== 'countup'" class="countdown-config">
              <label v-if="mode === 'pomodoro'" class="timer-field">番茄专注时长（分）
                <input v-model.number="focusMinutes" class="field tabular-nums" type="number" min="1" max="180" step="1" :disabled="timing" />
              </label>
              <div v-else class="duration-presets" role="group" aria-label="快捷专注时长">
                <button v-for="minutes in presets" :key="minutes" class="btn btn-quiet tabular-nums" type="button"
                  :aria-pressed="!showCustom && countdownMinutes === minutes" :disabled="timing" @click="selectPreset(minutes)">
                  {{ formatDuration(minutesToSeconds(minutes)).text }}
                </button>
                <button class="btn btn-quiet" type="button" :aria-pressed="showCustom" :disabled="timing" @click="customize">自定义</button>
              </div>
              <label v-if="mode === 'countdown' && showCustom" class="timer-field">自定义专注时长（分）
                <input ref="customInput" v-model.number="countdownMinutes" class="field tabular-nums" type="number" min="1" max="180" step="1" :disabled="timing" />
              </label>
              <div class="rest-settings">
                <label class="timer-field">休息时长（分）
                  <input v-model.number="restMinutes" class="field tabular-nums" type="number" min="1" max="180" step="1" :disabled="timing" />
                </label>
                <label class="rest-toggle"><input v-model="autoRest" type="checkbox" :disabled="timing" /> 自动开始休息</label>
              </div>
            </div>
            <label class="timer-field">任务名称
              <input v-model="task.title" class="field" :disabled="timing" maxlength="160" placeholder="例如：线性代数第三章" @input="task.id = null" />
            </label>
            <label class="timer-field">科目标签
              <input v-model="task.subject" class="field" :disabled="timing" maxlength="40" placeholder="例如：数学" />
            </label>
            <label class="timer-field">备注
              <textarea v-model="task.notes" class="field" :disabled="timing" maxlength="5000" rows="2" placeholder="写下本次专注目标"></textarea>
            </label>
          </div>
        </div>

        <p v-if="validationError" class="status-error tabular-nums" role="alert">{{ validationError }}</p>
        <p v-else-if="currentNotice" class="timer-notice tabular-nums" role="status">{{ currentNotice }}</p>
        <slot name="footer" />
      </section>
    </Teleport>
  </div>
</template>

<style scoped>
.timer-spot { min-width: 0; }
.timer-panel { padding:clamp(16px,2.45vw,28px); min-width:0; container-type:inline-size; border-radius:20px;
  background:radial-gradient(ellipse at center 34%,var(--accent-soft),transparent 70%),var(--surface); }
.timer-heading, .pure-toolbar, .timer-actions, .decision-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.timer-heading { justify-content: space-between; }
.timer-heading h2, .decision-dialog h2 { font-weight: 700; font-size: 1.1rem; margin: 0; }
.timer-tabs { display: inline-flex; gap: 4px; margin-block: 14px 18px; padding: 3px; background: var(--surface-alt); border: 1px solid var(--line); border-radius: 9px; }
.timer-tabs button { color: var(--muted); border: 0; background: transparent; border-radius: 6px; padding: 6px 16px; font: inherit; font-size: .85rem; cursor: pointer; }
.timer-tabs button[aria-pressed="true"] { color: var(--accent); font-weight: 700; background: var(--surface); }
.timer-content, .timer-config, .countdown-config { display: grid; min-width: 0; gap: 12px; }
.timer-content { gap: 22px; align-items: start; }
.timer-display { display: grid; gap: 14px; min-width: 0; justify-items: center; align-self: center; }
.timer-ring { width:min(100%,218px); aspect-ratio:1; padding:7px; border-radius:50%; border:1px solid var(--line);
  background:conic-gradient(var(--accent) var(--progress),var(--accent-soft) 0deg); box-shadow:0 10px 28px #321c4224; }
.timer-dial { display: flex; width: 100%; height: 100%; flex-direction: column; justify-content: center; align-items: center; gap: 5px; border-radius: 50%; background: var(--surface); }
.timer-value { font:650 clamp(2rem,8vw,3.15rem)/1.08 var(--sans); font-variant-numeric:tabular-nums; }
.timer-phase, .rest-toggle { color: var(--muted); font-size: .8rem; }
.timer-actions { justify-content: center; }
.timer-field { min-width: 0; display: grid; gap: 4px; font-size: .8rem; font-weight: 650; }
.timer-field .field { width: 100%; min-width: 0; font-weight: 400; }
.duration-presets { display: flex; flex-wrap: wrap; gap: 4px; }
.duration-presets .btn { padding-inline: 7px; font-size: .75rem; white-space: nowrap; }
.duration-presets .btn[aria-pressed="true"] { color: var(--accent); background: var(--accent-soft); }
.rest-settings { display: grid; grid-template-columns: minmax(100px, 1fr) auto; gap: 8px; align-items: end; }
.rest-toggle { min-height: 41px; display: inline-flex; gap: 5px; align-items: center; }
.timer-notice, .timer-panel .status-error { margin-top: 14px; font-size: .875rem; }
.timer-notice { color: var(--accent); }
.pure-dialog, .decision-dialog { width: min(calc(100% - 32px), 660px); max-height: calc(100% - 32px); margin: auto; background: var(--surface); color: var(--text); border-radius: 16px; }
.pure-dialog { border: 0; padding: 0; }
.pure-dialog::backdrop { background: var(--canvas); }
.pure-dialog .timer-ring { width: min(100%, 230px); }
.decision-dialog { width: min(calc(100% - 32px), 395px); padding: 20px; }
.decision-dialog::backdrop { background: rgb(15 19 29 / 54%); }
.decision-dialog h2 { margin-bottom: 6px; }
.decision-duration { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin: 14px 0; }
.decision-actions { justify-content: flex-end; }
@container (min-width: 460px) {
  .timer-content.with-settings { grid-template-columns: minmax(175px, .9fr) minmax(200px, 1fr); }
}
@media (max-width: 425px) {
  .pure-toolbar span { display: none; }
  .rest-settings { grid-template-columns: 1fr; gap: 4px; }
  .rest-toggle { min-height: 30px; }
}
</style>
