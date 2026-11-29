import { computed, reactive, ref, watch } from 'vue'
import { defineStore, storeToRefs } from 'pinia'
import { pinia } from './accountStores.js'
import { activeArchiveId, saveEntry, user } from '../repository/index.ts'
import { useFeedback } from '../components/study/useFeedback.js'
import { backgroundTimerSupported, showOngoingTimer, clearOngoingTimer } from '../utils/nativeNotifications.js'
import { localDate, minutesToSeconds } from '../lib/dates.js'
import { formatDuration } from '../utils/format.js'
import { nativeActive } from '../utils/nativeLifecycle.js'
import { readStudyPreferences, writeStudyPreferences } from '../components/study/studyPreferences.js'

export const LONG_FOCUS_MS = 90 * 60_000
export const LONG_FOCUS_NOTICE = `已专注${formatDuration(LONG_FOCUS_MS / 1000).text}，建议起身休息`
const MIN_FOCUS_SECONDS = 60

export const useTimerStore = defineStore('timer', () => {
  const feedback = useFeedback()
  const notice = ref('')
  const pendingFocus = ref([])
  const taskDraft = reactive({id:null,title:'',subject:'',notes:''})
  const savingFocus = reactive(new Set())
  const owner = () => activeArchiveId.value || user.value?.id || ''
  let timerOwner = owner()
  let studyVisible = false
  let attached = false
  const onNotice = message => { notice.value = message }
  function notify(kind) {
    if (kind === 'rest') onNotice('休息结束，可以开始下一段专注。')
    feedback.notify(kind)
  }
  const prepare = feedback.unlockAudio
  async function persistFocus(record) {
    if (savingFocus.has(record.id)) return
    const profile = owner()
    savingFocus.add(record.id)
    try {
      await saveEntry(record)
      if (owner() !== profile) return
      pendingFocus.value = pendingFocus.value.filter(row => row.id !== record.id)
      onNotice('专注记录已保存。')
    } catch {
      if (owner() === profile) onNotice('有专注记录等待保存。')
    } finally { savingFocus.delete(record.id) }
  }
  function onSave(record, ended) {
    if (owner() !== timerOwner || pendingFocus.value.some(row => row.id === record.id)) return
    const entry = { ...record, record_date: localDate(ended) }
    pendingFocus.value.push(entry)
    onNotice('正在保存专注记录…')
    void persistFocus(entry)
  }

  const preferences = readStudyPreferences()
  const mode = ref('pomodoro')
  const state = ref('idle')
  const phase = ref('focus')
  const focusMinutes = ref(preferences.focusMinutes)
  const countdownMinutes = ref(preferences.countdownMinutes)
  const restMinutes = ref(preferences.restMinutes)
  const autoRest = ref(preferences.autoRest)
  watch([focusMinutes, countdownMinutes, restMinutes, autoRest],
    ([focusMinutes, countdownMinutes, restMinutes, autoRest]) => writeStudyPreferences({ focusMinutes, countdownMinutes, restMinutes, autoRest }),
    { flush: 'sync' })
  const elapsedMs = ref(0)
  const plannedMs = ref(0)
  const pendingDecision = ref(null)
  const validationError = ref('')

  const accumulatedMs = ref(0)
  const startedAt = ref(null)
  let backgroundGeneration = 0
  let hiddenAt = null
  let frame = null
  let deadlineTimer = null
  let attempt
  let decision
  let warned = false
  let wakeLock = null
  let acquiringWakeLock = false
  let wakeGeneration = 0

  function configuredMs(minutes) {
    const amount = Number(minutes)
    return Number.isInteger(amount) && amount >= 1 && amount <= 180 ? minutesToSeconds(amount) * 1000 : 0
  }

  const isCountdown = computed(() => phase.value === 'rest' || mode.value !== 'countup')
  const selectedFocusMinutes = computed(() => mode.value === 'countdown' ? countdownMinutes.value : focusMinutes.value)
  const durationMs = computed(() => {
    if (state.value !== 'idle') return plannedMs.value
    return configuredMs(phase.value === 'rest' ? restMinutes.value : selectedFocusMinutes.value)
  })
  const endAt = computed(() => startedAt.value !== null && isCountdown.value
    ? startedAt.value + plannedMs.value - accumulatedMs.value : null)
  const remainSec = computed(() => isCountdown.value ? Math.ceil(Math.max(0, durationMs.value - elapsedMs.value) / 1000) : 0)
  const elapsedSeconds = computed(() => Math.floor(elapsedMs.value / 1000))
  const label = computed(() => {
    const seconds = isCountdown.value
      ? remainSec.value
      : elapsedSeconds.value
    const pad = value => String(value).padStart(2, '0')
    const minutes = Math.floor(seconds / 60)
    return seconds < 3600
      ? `${pad(minutes)}:${pad(seconds % 60)}`
      : `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:${pad(seconds % 60)}`
  })
  const progress = computed(() => {
    if (!isCountdown.value) return Math.min(1, elapsedMs.value / LONG_FOCUS_MS)
    return durationMs.value ? Math.max(0, 1 - elapsedMs.value / durationMs.value) : 0
  })

  const inForeground = () => !document.hidden && nativeActive.value

  function stopFrame() {
    if (frame !== null) window.cancelAnimationFrame(frame)
    frame = null
  }

  async function acquireWakeLock() {
    const service = window.navigator?.wakeLock
    if (!service || !studyVisible || !inForeground() || state.value !== 'running' || acquiringWakeLock
      || (wakeLock && !wakeLock.released)) return
    const generation = wakeGeneration
    acquiringWakeLock = true
    try {
      const lock = await service.request('screen')
      if (generation !== wakeGeneration || !inForeground() || state.value !== 'running') {
        await lock.release()
        return
      }
      wakeLock = lock
    } catch {
      // Some devices restrict screen Wake Lock. Elapsed time still follows the clock.
    } finally {
      if (generation === wakeGeneration) acquiringWakeLock = false
    }
  }

  function releaseWakeLock() {
    wakeGeneration += 1
    acquiringWakeLock = false
    const lock = wakeLock
    wakeLock = null
    if (lock && !lock.released) void lock.release().catch(() => {})
  }

  function currentElapsed(at) {
    return accumulatedMs.value + (startedAt.value === null ? 0 : Math.max(0, at - startedAt.value))
  }

  function stopClock() {
    startedAt.value = null
    hiddenAt = null
    stopFrame()
    if (deadlineTimer !== null) window.clearTimeout(deadlineTimer)
    deadlineTimer = null
    removeBackgroundAlert()
    releaseWakeLock()
  }

  function clearSegment() {
    stopClock()
    accumulatedMs.value = 0
    pendingDecision.value = null
    decision = undefined
    elapsedMs.value = 0
    plannedMs.value = 0
    attempt = undefined
    warned = false
    state.value = 'idle'
    validationError.value = ''
  }

  function scheduleFrame() {
    if (frame !== null || !studyVisible || !inForeground() || state.value !== 'running') return
    frame = window.requestAnimationFrame(() => {
      frame = null
      syncClock(Date.now())
      scheduleFrame()
    })
  }

  function scheduleDeadline() {
    if (!isCountdown.value || state.value !== 'running' || deadlineTimer !== null) return
    // A background tab may suspend animation frames but still deliver ordinary timeouts.
    const remaining = Math.max(0, plannedMs.value - currentElapsed(Date.now()))
    deadlineTimer = window.setTimeout(() => {
      deadlineTimer = null
      syncClock(Date.now())
      scheduleDeadline()
    }, remaining)
  }

  function runClock(at) {
    startedAt.value = at
    state.value = 'running'
    scheduleFrame()
    scheduleDeadline()
    if (!inForeground()) visibilityChanged()
    void acquireWakeLock()
  }

  function freeze(at) {
    accumulatedMs.value = currentElapsed(at)
    elapsedMs.value = accumulatedMs.value
    stopClock()
    state.value = 'paused'
  }

  function showLongFocusNotice() {
    if (phase.value === 'focus' && mode.value === 'countup' && !warned && elapsedMs.value >= LONG_FOCUS_MS) {
      warned = true
      onNotice?.(LONG_FOCUS_NOTICE)
    }
  }

  function finishSegment() {
    stopClock()
    accumulatedMs.value = 0
    state.value = 'finished'
  }

  function saveFocus(finishedAt, completed, reason) {
    const record = attempt
    attempt = undefined
    if (!record) return
    const durationSec = elapsedSeconds.value
    if (durationSec < MIN_FOCUS_SECONDS) {
      onNotice?.(`专注不足${formatDuration(MIN_FOCUS_SECONDS).text}，未计入专注时长`)
      return
    }
    onSave?.({
      ...record,
      duration_sec: durationSec,
      planned_sec: plannedMs.value / 1000,
      is_completed: completed,
      end_reason: reason,
    }, new Date(finishedAt))
  }

  function beginRest(at) {
    const restMs = configuredMs(restMinutes.value)
    if (!restMs) {
      validationError.value = '休息时长须为1–180分。'
      return
    }
    clearSegment()
    phase.value = 'rest'
    plannedMs.value = restMs
    runClock(at)
  }

  function syncClock(at) {
    if (state.value !== 'running' || startedAt.value === null) return
    const elapsed = currentElapsed(at)
    if (!isCountdown.value || elapsed < plannedMs.value) {
      elapsedMs.value = elapsed
      showLongFocusNotice()
      return
    }
    const finishedAt = endAt.value
    elapsedMs.value = plannedMs.value
    finishSegment()
    if (phase.value === 'rest') {
      notify?.('rest')
      return
    }
    try {
      notify?.('focus')
    } finally {
      saveFocus(finishedAt, true, 'auto')
      if (autoRest.value) {
        beginRest(finishedAt)
        syncClock(at)
      }
    }
  }

  function start(task) {
    if (pendingDecision.value || state.value === 'running') return
    validationError.value = ''
    if (state.value === 'paused') {
      prepare?.()
      runClock(Date.now())
      return
    }
    if (state.value === 'finished') clearSegment()
    if (phase.value === 'rest') {
      prepare?.()
      beginRest(Date.now())
      return
    }

    timerOwner = owner()
    const title = task?.title?.trim()
    if (!title) {
      validationError.value = '请先填写本次专注的任务名称。'
      return
    }
    const duration = isCountdown.value ? configuredMs(selectedFocusMinutes.value) : 0
    if (isCountdown.value && !duration) {
      validationError.value = '专注时长须为1–180分。'
      return
    }
    const subject = task?.subject?.trim() ?? ''
    attempt = {
      id: window.crypto.randomUUID(),
      kind: 'focus',
      mode: mode.value === 'countup' ? 'countup' : 'countdown',
      title,
      tags: subject ? [subject] : [],
      notes: task?.notes?.trim() ?? '',
      payload: { subject },
      ...(task?.id ? { task_id: task.id } : {}),
    }
    plannedMs.value = duration
    prepare?.()
    runClock(Date.now())
  }

  function pause() {
    if (pendingDecision.value || state.value !== 'running') return
    const at = Date.now()
    const previousPhase = phase.value
    syncClock(at)
    if (state.value === 'running' && phase.value === previousPhase) freeze(at)
  }

  function reset() {
    if (!pendingDecision.value) clearSegment()
  }

  function startRest() {
    if (pendingDecision.value || state.value !== 'finished' || phase.value !== 'focus' || !isCountdown.value) return
    prepare?.()
    beginRest(Date.now())
  }

  function returnToFocus() {
    if (pendingDecision.value) return
    clearSegment()
    phase.value = 'focus'
  }

  function switchMode(nextMode) {
    returnToFocus()
    mode.value = nextMode
  }

  function openDecision(kind, nextMode) {
    const at = Date.now()
    const previousPhase = phase.value
    syncClock(at)
    if (state.value === 'finished' || phase.value !== previousPhase) {
      if (kind === 'switch') switchMode(nextMode)
      return
    }
    const resume = state.value === 'running'
    if (resume) freeze(at)
    decision = { at, resume }
    pendingDecision.value = { kind, seconds: elapsedSeconds.value, phase: phase.value, nextMode }
  }

  function requestMode(nextMode) {
    if (!['pomodoro', 'countdown', 'countup'].includes(nextMode) || nextMode === mode.value || pendingDecision.value) return
    if (['running', 'paused'].includes(state.value)) openDecision('switch', nextMode)
    else switchMode(nextMode)
  }

  function requestFinish() {
    if (pendingDecision.value || !['running', 'paused'].includes(state.value)
      || phase.value !== 'focus' || mode.value !== 'countup') return
    openDecision('finish')
  }

  function resolveDecision(option) {
    const pending = pendingDecision.value
    if (!pending) return
    const choices = pending.kind === 'switch' ? ['save', 'cancel'] : ['save', 'discard', 'cancel']
    if (!choices.includes(option)) return
    const details = decision
    pendingDecision.value = null
    decision = undefined
    if (option === 'cancel') {
      if (details.resume) runClock(Date.now())
      return
    }
    finishSegment()
    if (option === 'save' && pending.phase === 'focus') {
      saveFocus(details.at, mode.value === 'countup', 'manual')
      if (pending.kind === 'finish') notify?.('focus')
    }
    if (option === 'discard') {
      attempt = undefined
      onNotice?.('本次专注已放弃')
    }
    if (pending.kind === 'switch') switchMode(pending.nextMode)
  }

  function removeBackgroundAlert() {
    backgroundGeneration++
    void clearOngoingTimer()
  }

  function visibilityChanged() {
    const now = Date.now()
    if (!inForeground()) {
      if (state.value !== 'running' || hiddenAt !== null) return
      if (!feedback.settings.backgroundAlerts || !backgroundTimerSupported()) {
        pauseForDeparture(now)
        if (feedback.settings.backgroundAlerts && !backgroundTimerSupported())
          onNotice('当前设备无法显示常驻通知，计时已暂停。')
        return
      }
      hiddenAt = now
      const requestedAt = hiddenAt
      stopFrame()
      releaseWakeLock()
      const generation = ++backgroundGeneration
      void showOngoingTimer({ countdown: isCountdown.value, when: endAt.value ?? now - currentElapsed(now),
        segment: phase.value }).then(shown => {
        if (shown || generation !== backgroundGeneration || state.value !== 'running') return
        pauseForDeparture(requestedAt)
        onNotice('系统通知不可用，计时已暂停。')
      })
      return
    }
    hiddenAt = null
    removeBackgroundAlert()
    syncClock(now)
    scheduleFrame()
    void acquireWakeLock()
  }

  function pauseForDeparture(now = Date.now()) {
    if (state.value === 'running') { syncClock(now); if (state.value === 'running') freeze(now) }
    if (decision) decision.resume = false
  }

  function pageDeparted() {
    clearSegment()
    phase.value = 'focus'
  }

  function routeChanged(isStudy) {
    if (studyVisible && !isStudy) pauseForDeparture()
    studyVisible = isStudy
  }

  function attach(router) {
    if (attached) return () => {}
    attached = true
    routeChanged(router.currentRoute.value.name === 'study')
    const stopRoute = router.afterEach((to, _, failure) => { if (!failure) routeChanged(to.name === 'study') })
    const stopApp = watch(nativeActive, visibilityChanged, { flush: 'sync' })
    const stopOwner = watch(owner, () => {
      clearSegment()
      phase.value = 'focus'
      pendingFocus.value = []
      Object.assign(taskDraft,{id:null,title:'',subject:'',notes:''})
      notice.value = ''
      timerOwner = owner()
    }, { flush: 'sync' })
    const stopSetting = watch(() => feedback.settings.backgroundAlerts, enabled => {
      if (!enabled && state.value === 'running' && !inForeground()) pauseForDeparture()
    })
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('pagehide', pageDeparted)
    return () => {
      attached = false
      pauseForDeparture()
      stopRoute(); stopApp(); stopOwner(); stopSetting()
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.removeEventListener('pagehide', pageDeparted)
    }
  }

  watch(state, (next, previous) => {
    if (next === 'running' && ['idle', 'finished'].includes(previous) && !pendingFocus.value.length) notice.value = ''
  })

  return {
    mode, state, phase, focusMinutes, countdownMinutes, restMinutes, autoRest, label, progress, taskDraft,
    accumulatedMs, startedAt, endAt, remainSec, validationError, pendingDecision, elapsedSeconds,
    notice, pendingFocus, savingFocus, persistFocus, attach,
    start, pause, reset, requestMode, requestFinish, resolveDecision, startRest, returnToFocus,
  }
})

export function useStudyTimer() {
  const timer = useTimerStore(pinia)
  return { ...timer, ...storeToRefs(timer) }
}
