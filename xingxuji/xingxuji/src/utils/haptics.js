import { isNativeApp } from './platform.ts'

const patterns = {
  light: [250],
  standard: [300, 150, 300, 150, 300],
}

export function supportsVibration(browser = globalThis.window?.navigator) {
  if (isNativeApp()) return true
  if (!browser || typeof browser.vibrate !== 'function') return false
  const isIOS = /iPad|iPhone|iPod/i.test(browser.userAgent)
    || (/Mac/i.test(browser.platform) && browser.maxTouchPoints > 1)
  return !isIOS
}

export function requestVibration(strength = 'standard') {
  const browser = globalThis.window?.navigator
  if (!supportsVibration(browser)) return 'unsupported'
  if (globalThis.document?.hidden) return 'hidden'
  if (isNativeApp()) {
    const pattern = patterns[strength] ?? patterns.standard
    void import('@capacitor/haptics').then(async ({ Haptics }) => {
      for (let index = 0; index < pattern.length; index += 2) {
        await Haptics.vibrate({ duration: pattern[index] })
        if (index+1 < pattern.length) await new Promise(resolve => setTimeout(resolve,pattern[index]+pattern[index+1]))
      }
    }).catch(() => {})
    return 'accepted'
  }
  try {
    return browser.vibrate(patterns[strength] ?? patterns.standard) ? 'accepted' : 'blocked'
  } catch {
    return 'blocked'
  }
}
