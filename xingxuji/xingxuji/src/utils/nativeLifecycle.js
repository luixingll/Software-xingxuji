import { readonly, ref } from 'vue'
import { isNativeApp } from './platform.ts'

export function createNativeLifecycle() {
  const active = ref(true)
  let seenActive = false
  let resumed = false
  let consumed = false

  function applyState(isActive) {
    if (isActive) {
      if (seenActive && !active.value) resumed = true
      seenActive = true
    }
    active.value = isActive
  }

  function takeColdStart() {
    const cold = !consumed && !resumed
    consumed = true
    return cold
  }

  return { active: readonly(active), applyState, takeColdStart }
}

const lifecycle = createNativeLifecycle()
export const nativeActive = lifecycle.active
export const takeNativeColdStart = lifecycle.takeColdStart
let started
let listener
let ended = false

export function startNativeLifecycle() {
  if (!isNativeApp()) return Promise.resolve()
  started ??= (async () => {
    const { App } = await import('@capacitor/app')
    let notified = false
    listener = await App.addListener('appStateChange', ({ isActive }) => {
      if (ended) return
      notified = true
      lifecycle.applyState(isActive)
    })
    if (ended) { await listener.remove(); return }
    const initial = await App.getState()
    if (!notified && !ended) lifecycle.applyState(initial.isActive)
  })().catch(() => {})
  return started
}

export function stopNativeLifecycle() {
  ended = true
  void listener?.remove().catch(() => {})
}
