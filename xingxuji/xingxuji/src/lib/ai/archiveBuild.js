import { appStore } from '../../stores/appStore.js'

export const localArchiveBuild = appStore.platform.native && import.meta.env.VITE_ENABLE_NATIVE_ARCHIVE !== 'false' ||
  appStore.platform.desktop && import.meta.env.VITE_TAURI_LOCAL_ARCHIVE === 'true'
