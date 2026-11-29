import { appStore } from '../stores/appStore.js'
import { takeNativeColdStart } from '../utils/nativeLifecycle.js'

export function startupDestination(to, { platform, localArchive, coldStart, signedIn, firstNavigation, publicPage }) {
  if (publicPage) return true
  if (platform.native && firstNavigation && coldStart) return to === 'welcome' ? true : { name: 'welcome', replace: true }
  if (to === 'welcome') return { name: 'home', replace: true }
  if (localArchive) return to === 'login' || to === 'reset-password' ? { name: 'home', replace: true } : true
  if (to === 'reset-password') return true
  if (to === 'login') return signedIn ? { name: 'home', replace: true } : true
  return signedIn ? true : { name: 'login', replace: true }
}

export function isNativeLaunchEntry(navigationType, { pathname, hash }) {
  return navigationType !== 'reload' && navigationType !== 'back_forward'
    && (pathname === '/' || !pathname) && (!hash || hash === '#/')
}

export function createStartupGuard(ready, signedIn) {
  const native = appStore.platform.native
  const launchEntry = native && isNativeLaunchEntry(performance.getEntriesByType('navigation')[0]?.type, window.location)
  let firstNavigation = true
  let welcomePending = false
  return async to => {
    await ready
    if (welcomePending && to.name === 'welcome') {
      welcomePending = false
      return true
    }
    const result = startupDestination(to.name, {
      ...appStore, coldStart: launchEntry && firstNavigation && takeNativeColdStart(), signedIn: signedIn(), firstNavigation,
      publicPage: to.meta.public,
    })
    firstNavigation = false
    welcomePending = result?.name === 'welcome'
    return result
  }
}
