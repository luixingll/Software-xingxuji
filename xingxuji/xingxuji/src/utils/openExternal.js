import { isDesktop, isNativeApp } from './platform.ts'

export async function openExternal(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:') throw new Error('外部网址须使用 HTTPS。')

  if (isDesktop()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url.href)
  } else if (isNativeApp()) {
    const { AppLauncher } = await import('@capacitor/app-launcher')
    const { completed } = await AppLauncher.openUrl({ url: url.href })
    if (!completed) throw new Error('系统未能打开网址。')
  } else {
    throw new Error('此操作仅在星序集应用中可用。')
  }
}
