import { isDesktop, isNativeApp, isWeb, nativeOS } from '../utils/platform.ts'

const platform = Object.freeze({ desktop: isDesktop(), native: isNativeApp(), web: isWeb(), mobileOS: nativeOS() })
const direct = import.meta.env.VITE_DIRECT_MODE === 'true'

export const appStore = Object.freeze({ platform, direct, localArchive: direct || !platform.web })
