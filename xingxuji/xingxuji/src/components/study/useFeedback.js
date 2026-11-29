import { effectScope, reactive, watch } from 'vue'
import { requestVibration, supportsVibration } from '../../utils/haptics.js'

const STORAGE_KEY = 'sx_feedback'
const ATTACK = 0.012
const NOTE_DURATION = 0.4
const NOTE_SPACING = 0.35
const FLOOR = 0.0001
const OVERTONES = [[1, 1], [2, 1 / 2], [3, 1 / 3]]
const TONES = {
  bell: { frequencies: [1320, 1254, 1188], fallAt: 0.18, fallGain: 0.18, tailGain: 0.045 },
  tick: { frequencies: [1452, 1452, 1452], fallAt: 0.09, fallGain: 0.10, tailGain: 0.022 },
  triple: { frequencies: [1188, 1320, 1452], fallAt: 0.20, fallGain: 0.20, tailGain: 0.040 },
}
const defaults = {
  focusSound: true,
  restSound: true,
  volume: 70,
  style: 'bell',
  vibrate: false,
  backgroundAlerts: false,
  vibrationStrength: 'standard',
}

const settings = reactive({ ...defaults })
let storageBound = false
let applyingStorage = false
let audioContext
let compressor
let pendingVibration = false

function validatedSettings(value) {
  const result = { ...defaults }
  for (const field of ['focusSound', 'restSound', 'vibrate', 'backgroundAlerts']) {
    if (typeof value?.[field] === 'boolean') result[field] = value[field]
  }
  if (Number.isFinite(value?.volume)) result.volume = Math.round(Math.min(100, Math.max(0, value.volume)))
  if (Object.hasOwn(TONES, value?.style)) result.style = value.style
  if (['light', 'standard'].includes(value?.vibrationStrength)) result.vibrationStrength = value.vibrationStrength
  return result
}

function bindStorage() {
  if (storageBound || typeof window === 'undefined') return
  storageBound = true

  function restore(raw) {
    try {
      applyingStorage = true
      Object.assign(settings, validatedSettings(JSON.parse(raw)))
    } catch {
      // Keep the current settings if a saved value cannot be decoded.
    } finally {
      applyingStorage = false
    }
  }

  try {
    restore(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    // Some optional/private browser contexts deny access to storage.
  }
  effectScope(true).run(() => {
    watch(settings, () => {
      if (!settings.vibrate) pendingVibration = false
      if (applyingStorage) return
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(validatedSettings(settings)))
      } catch {
        // Session settings still apply when storage is unavailable.
      }
    }, { flush: 'sync' })
  })
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) restore(event.newValue)
  })
  globalThis.document?.addEventListener('visibilitychange', () => {
    if (!document.hidden && pendingVibration) doVibrate()
  })
}

function setupCompressor(context) {
  const node = context.createDynamicsCompressor()
  node.threshold.value = -18
  node.knee.value = 12
  node.ratio.value = 8
  node.attack.value = 0.003
  node.release.value = 0.25
  node.connect(context.destination)
  return node
}

// Call from an explicit start or preview gesture so the browser can resume audio.
async function unlockAudio() {
  const browser = globalThis.window
  const Audio = browser?.AudioContext ?? browser?.webkitAudioContext
  if (!Audio) return false
  try {
    if (browser.navigator?.audioSession && browser.navigator.audioSession.type !== 'playback') {
      browser.navigator.audioSession.type = 'playback'
    }
  } catch {
    // Unsupported devices keep their default audio routing.
  }
  try {
    if (!audioContext || audioContext.state === 'closed') {
      const context = new Audio()
      compressor = setupCompressor(context)
      audioContext = context
    }
    if (audioContext.state !== 'running') await audioContext.resume()
    return audioContext.state === 'running'
  } catch {
    return false
  }
}

function playTone() {
  const volume = validatedSettings(settings).volume
  if (audioContext?.state !== 'running' || volume === 0) return false
  try {
    const profile = TONES[settings.style] ?? TONES.bell
    const output = audioContext.createGain()
    output.gain.value = 0.15 + (1.8 - 0.15) * (volume / 100)
    output.connect(compressor)
    const start = audioContext.currentTime + 0.01

    profile.frequencies.forEach((frequency, index) => {
      const time = start + index * NOTE_SPACING
      const end = time + NOTE_DURATION
      const envelope = audioContext.createGain()
      envelope.gain.setValueAtTime(FLOOR, time)
      envelope.gain.exponentialRampToValueAtTime(0.42, time + ATTACK)
      envelope.gain.exponentialRampToValueAtTime(profile.fallGain, time + profile.fallAt)
      envelope.gain.exponentialRampToValueAtTime(profile.tailGain, time + NOTE_SPACING)
      envelope.gain.exponentialRampToValueAtTime(FLOOR, end)
      envelope.connect(output)

      OVERTONES.forEach(([harmonic, weight], voice) => {
        const oscillator = audioContext.createOscillator()
        const overtone = audioContext.createGain()
        oscillator.type = 'sine'
        oscillator.frequency.value = frequency * harmonic
        overtone.gain.value = weight
        oscillator.connect(overtone)
        overtone.connect(envelope)
        oscillator.onended = () => {
          oscillator.disconnect()
          overtone.disconnect()
          if (voice === OVERTONES.length - 1) {
            envelope.disconnect()
            if (index === profile.frequencies.length - 1) output.disconnect()
          }
        }
        oscillator.start(time)
        oscillator.stop(end)
      })
    })
    return true
  } catch {
    return false
  }
}

function doVibrate() {
  if (!settings.vibrate) return false
  const result = requestVibration(settings.vibrationStrength)
  pendingVibration = result === 'hidden'
  return result === 'accepted'
}

function testVibration() {
  return requestVibration(settings.vibrationStrength)
}

function notify(kind) {
  if (kind !== 'focus' && kind !== 'rest') return
  if (kind === 'focus' ? settings.focusSound : settings.restSound) playTone()
  doVibrate()
}

export function useFeedback() {
  bindStorage()
  return { settings, vibrationSupported: supportsVibration(), unlockAudio, playTone, doVibrate, testVibration, notify }
}
