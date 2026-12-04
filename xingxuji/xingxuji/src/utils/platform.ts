import { Capacitor } from '@capacitor/core'

const desktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
const native = !desktop && Capacitor.isNativePlatform()

export const isDesktop = () => desktop
export const isNativeApp = () => native
export const isNativePlatform = () => desktop || native
export const isWeb = () => !isNativePlatform()
export const nativeOS = () => native ? Capacitor.getPlatform() : ''
