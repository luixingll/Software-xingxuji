import { appStore } from '../stores/appStore.js'

const onboardingKey = 'xingxuji:first_launch_done'

export function completeLocalOnboarding() {
  localStorage.setItem(onboardingKey, 'true')
}

export function localOnboardingPending() {
  return !localStorage.getItem(onboardingKey)
}

export function startupDestination(to, { platform, localArchive, direct, signedIn, firstNavigation, needsOnboarding, publicPage, replayGuide }) {
  if (publicPage) return true
  const hasGuide = platform.native || platform.desktop
  if (to === 'welcome' && hasGuide && replayGuide) return true
  if (localArchive && !direct && firstNavigation && needsOnboarding) {
    if (to === 'login' || to === 'welcome' && hasGuide) return true
    return { name:hasGuide ? 'welcome' : 'login', replace:true }
  }
  if (to === 'welcome') return { name: 'home', replace: true }
  if (localArchive) return to === 'reset-password' || (direct && to === 'login') ? { name: 'home', replace: true } : true
  if (to === 'reset-password') return true
  if (to === 'login') return signedIn ? { name: 'home', replace: true } : true
  return signedIn ? true : { name: 'login', replace: true }
}

export function isNativeLaunchEntry(navigationType, { pathname, hash }) {
  return navigationType !== 'reload' && navigationType !== 'back_forward'
    && (pathname === '/' || !pathname) && (!hash || hash === '#/')
}

export function createStartupGuard(ready, signedIn, hasLocalSession = signedIn) {
  let firstNavigation = true
  let welcomePending = false
  return async to => {
    await ready
    if (welcomePending && to.name === 'welcome') {
      welcomePending = false
      return true
    }
    const result = startupDestination(to.name, {
      ...appStore, signedIn:signedIn(), firstNavigation, replayGuide:to.query.guide === '1',
      needsOnboarding: appStore.localArchive && !appStore.direct && !hasLocalSession() && localOnboardingPending(),
      publicPage: to.meta.public,
    })
    firstNavigation = false
    welcomePending = result?.name === 'welcome'
    return result
  }
}
