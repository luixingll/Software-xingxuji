import { Capacitor, registerPlugin } from '@capacitor/core'
import { nativeOS } from './platform.ts'

const ongoing = registerPlugin('OngoingFocus')
let pending = Promise.resolve()
let version = 0
export const backgroundTimerSupported = () => nativeOS() === 'android' && Capacitor.isPluginAvailable('OngoingFocus')

export async function requestTimerNotificationPermission() {
  if (!backgroundTimerSupported()) return false
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    const { display } = await LocalNotifications.checkPermissions()
    return display === 'granted' || (await LocalNotifications.requestPermissions()).display === 'granted'
  } catch { return false }
}

export function showOngoingTimer(input) {
  if (!backgroundTimerSupported()) return Promise.resolve(false)
  const expected = ++version
  const next = pending.then(async () => {
    if (expected !== version) return false
    return (await ongoing.show(input)).shown === true
  }).catch(() => false)
  pending = next
  return next
}

export function clearOngoingTimer() {
  if (!backgroundTimerSupported()) return Promise.resolve()
  const expected = ++version
  pending = pending.then(async () => { if (expected === version) await ongoing.clear() }).catch(() => {})
  return pending
}

export async function clearLegacyTimerNotifications() {
  if (!nativeOS()) return
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications')
    await LocalNotifications.cancel({ notifications: [{ id: 4201 }, { id: 4202 }] })
  } catch {}
}
