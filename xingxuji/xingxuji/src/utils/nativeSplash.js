import { isNativeApp } from './platform.ts'

let hiding
export function hideNativeSplash() {
  if (!isNativeApp()) return Promise.resolve()
  hiding ??= (async () => {
    const { SplashScreen } = await import('@capacitor/splash-screen')
    await SplashScreen.hide({ fadeOutDuration: 0 })
  })().catch(() => { hiding = undefined })
  return hiding
}
