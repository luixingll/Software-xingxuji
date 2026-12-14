<script setup>
import PrivacyGate from './components/settings/PrivacyGate.vue'
import { startPrivacy, isLocked, lockMask } from './lib/privacy.js'
import RecordSaveNotice from './components/RecordSaveNotice.vue'
import { BookOpen, CalendarDays, Home, Orbit, Moon, Search, Sun, Timer, WandSparkles } from 'lucide-vue-next'
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, provide, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { activeArchiveId, demoMode, signOut, startLocalArchiveMaintenance, syncStatus, user } from './repository/index.ts'
import { appStore } from './stores/appStore.js'
import { hideNativeSplash } from './utils/nativeSplash.js'
import { pinia } from './stores/accountStores.js'
import { currentSyncConflict } from './repository/local/sync.ts'
import { useTimerStore } from './stores/timerStore.js'
import { stopNativeLifecycle } from './utils/nativeLifecycle.js'
import { invalidatePages, releaseListPages } from './lib/pageCache.js'
import { webBackupNotice, dismissWebBackupNotice } from './repository/cloud/backupNotice.js'
import { invalidateReviews } from './lib/reviewCache.js'
import { flushPhotoCleanup } from './lib/photos.js'
import { startImageKitQueue } from './lib/imageKitPhotos.js'
import NavigationDrawer from './components/NavigationDrawer.vue'
import TopNavigation from './components/TopNavigation.vue'
import ProfileAvatar from './components/profile/ProfileAvatar.vue'
import { profileAvatar, profileAvatarCloud, profileName, profileTheme as theme, startProfileSync, toggleProfileTheme } from './lib/profileData.js'
import { isWebAccount, checkAdministrator, isAdministrator, unreadMessages, refreshUnreadMessages } from './lib/webManagement.js'
import { createAppBack } from './utils/appBack.js'
import { nativeOS } from './utils/platform.ts'
import { localArchiveBuild } from './lib/ai/archiveBuild.js'

const SyncConflictDialog = defineAsyncComponent(() => import('./components/SyncConflictDialog.vue'))
const SearchPalette = defineAsyncComponent(() => import('./components/SearchPalette.vue'))
onUnmounted(startPrivacy())
const route = useRoute()
const router = useRouter()
const topbarTitle = computed(() => route.meta.title)
const standaloneRoutes = new Set(['login','welcome','reset-password'])
const showLogout = !demoMode
const cloudConnected = ref(false)
const storageLabel = computed(() => cloudConnected.value || isWebAccount ? '已连接云同步' : '本地档案 · SQLite')
let stopProfileSync
let stopLocalMaintenance
let stopImageKitQueue
let stopTimer
let stopReminders
let mounted = false
const reminderAlert = ref('')
const navOpen = ref(false)
const navDrawer = ref(null)
const searchOpen = ref(false)
const backupNotice = ref(null)
const globalError = ref('')
let noticeRequest = 0
const refreshInboxOnVisible = () => { if (!document.hidden) void refreshUnreadMessages().catch(() => {}) }
let stopNativeBack
let exitHintTimer
const exitHint = ref('')
const appBack = createAppBack(router, message => {
  clearTimeout(exitHintTimer)
  exitHint.value = message
  if (message) exitHintTimer = setTimeout(() => { exitHint.value = '' }, 2000)
})
provide('xingxuji-back', () => appBack.back())
const native = appStore.platform.native
const showBack = computed(() => route.name !== 'home' && (native || route.meta.section === 'records' || Boolean(route.query.day || route.query.wish)))
watch([navOpen,activeArchiveId], async ([open, archive], _, onCleanup) => {
  if (!open) return
  let current = true
  onCleanup(() => { current = false })
  cloudConnected.value = false
  if (!archive || appStore.direct) return
  try {
    const state = await syncStatus()
    if (current) cloudConnected.value = state.enabled
  } catch { /* Keep the local label while sync status is unavailable. */ }
})

const navigation = [
  { path: '/home', name: '动态首页', key: 'home', icon: Home },
  { path:'/atlas', name:'人生星图', key:'atlas', icon:Orbit },
  { path: '/study', name: '时光小屋', key: 'study', icon: Timer },
  { path: '/habits', name: '岁月循记', key: 'habits', icon: CalendarDays },
  { path: '/wanxiang', name: '万象留痕', key: 'records', icon: BookOpen },
  ...(localArchiveBuild ? [{ path: '/smart-entry', name: '智能拾录', key: 'smart-entry', icon: WandSparkles }] : []),
]
watch(theme, (value) => {
  document.documentElement.dataset.theme = value
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', value === 'dark' ? '#1b1a22' : '#f7f6f2')
  if (native) void import('@capacitor/core').then(({ SystemBars, SystemBarsStyle }) =>
    SystemBars.setStyle({ style: value === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light })).catch(() => {})
}, { immediate: true })
watch(() => user.value?.id, (id) => {
  navDrawer.value?.close()
  invalidateReviews()
  invalidatePages()
  searchOpen.value = false
  backupNotice.value = null
  if (id) retryPhotoCleanup()
  if (!id && route.name && !route.meta.public && !standaloneRoutes.has(route.name)) router.replace({ name: 'login' })
  if (isWebAccount) {
    isAdministrator.value = false
    unreadMessages.value = 0
    if (id) {
      void checkAdministrator().catch(()=>{})
      void refreshUnreadMessages().catch(()=>{})
    }
  }
},{immediate:true})
watch(() => route.fullPath, () => {
  navDrawer.value?.close()
  searchOpen.value = false
  globalError.value = route.query.denied==='admin' ? '无权限访问' : ''
},{immediate:true})
watch([() => route.name, () => user.value?.id], async ([name, owner]) => {
  const request = ++noticeRequest
  if (name !== 'home' || !owner || demoMode) return
  try {
    const notice = await webBackupNotice()
    if (request === noticeRequest) backupNotice.value = notice
  } catch {}
}, { immediate: true })

async function dismissBackupWarning() {
  try {
    await dismissWebBackupNotice(backupNotice.value.day)
    backupNotice.value = null
  } catch { globalError.value = '暂时无法关闭备份提示。' }
}

function retryPhotoCleanup() {
  if (!document.hidden) void flushPhotoCleanup().catch(() => {})
}

function dismissSplashAfterPageMount() {
  if (route.name && route.name !== 'welcome') void hideNativeSplash()
}
watch(() => route.name, dismissSplashAfterPageMount, { flush: 'post' })
watch(() => route.path.split('/').slice(0,3).join('/'),releaseListPages,{ flush:'sync' })

onMounted(() => {
  mounted = true
  dismissSplashAfterPageMount()
  window.addEventListener('storage', invalidateReviews)
  if (!native) window.addEventListener('keydown', searchShortcut)
  if (nativeOS() === 'android') void import('@capacitor/app').then(async ({ App }) => {
    const listener = await App.addListener('backButton', () => appBack.back(() => App.exitApp()))
    if (mounted) stopNativeBack = () => listener.remove()
    else await listener.remove()
  }).catch(() => {})
  stopProfileSync = startProfileSync()
  stopTimer = useTimerStore(pinia).attach(router)
  stopLocalMaintenance = startLocalArchiveMaintenance(message => { globalError.value = message })
  stopImageKitQueue = startImageKitQueue()
  retryPhotoCleanup()
  window.addEventListener('online', retryPhotoCleanup)
  document.addEventListener('visibilitychange', retryPhotoCleanup)
  if (isWebAccount) document.addEventListener('visibilitychange',refreshInboxOnVisible)
  void Promise.all([import('./lib/notifications.js'),import('./lib/localReminderRuntime.js')]).then(([settings,runtime]) => {
    if (!mounted) return
    const stopSettings = settings.startNotificationSettings()
    const stopRuntime = runtime.startLocalReminderRuntime()
    const stopAlert = watch(runtime.localReminderAlert,value => { reminderAlert.value = value })
    stopReminders = () => { stopSettings(); stopRuntime(); stopAlert() }
  }).catch(()=>{})
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange',refreshInboxOnVisible)
  mounted = false
  appBack.stop()
  clearTimeout(exitHintTimer)
  void stopNativeBack?.()
  stopReminders?.()
  window.removeEventListener('storage', invalidateReviews)
  window.removeEventListener('keydown', searchShortcut)
  stopProfileSync?.()
  stopLocalMaintenance?.()
  stopImageKitQueue?.()
  stopTimer?.()
  stopNativeLifecycle()
  window.removeEventListener('online', retryPhotoCleanup)
  document.removeEventListener('visibilitychange', retryPhotoCleanup)
})

async function toggleTheme() {
  globalError.value = ''
  try { await toggleProfileTheme() }
  catch (cause) { globalError.value = demoMode ? '保存失败，请重试。' : `暂时无法保存主题。 ${cause.message}` }
}
provide('xingxuji-theme', { theme, toggleTheme })

async function logout() {
  globalError.value = ''
  try {
    await signOut()
    if (!demoMode) await router.replace({ name: 'login' })
  } catch {
    globalError.value = '退出失败，请检查网络后重试。'
  }
}

async function openSearch() {
  if (route.name !== 'search') await router.push({ name:'search' })
  await nextTick()
  document.getElementById('record-search-input')?.focus()
}

function searchShortcut(event) {
  if (!user.value || !route.name || standaloneRoutes.has(route.name) || event.isComposing || event.altKey
      || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return
  event.preventDefault()
  if (!event.repeat) searchOpen.value = true
}
</script>

<template>
  <RouterView v-if="!route.name || standaloneRoutes.has(route.name)" />
  <RouterView v-else-if="route.name === 'about' && !user" v-slot="{ Component }">
    <component :is="Component" standalone />
  </RouterView>
  <div v-else-if="user" :key="user.id" class="app-layout">
    <a class="skip-link" href="#main-content">跳转到正文</a>
    <NavigationDrawer ref="navDrawer" :navigation="navigation" :settings-to="activeArchiveId ? '/settings' : '/profile#preferences'" :replace="native"
      :storage-label="storageLabel" :show-logout="showLogout" :show-admin="isWebAccount && isAdministrator"
      :show-inbox="isWebAccount" :unread-count="unreadMessages" @change="navOpen = $event" @logout="logout" />
    <div class="app-main">
      <TopNavigation :title="topbarTitle" :menu-open="navOpen" :show-back="showBack"
        @menu="navDrawer.open()" @back="appBack.back()">
          <button type="button" class="icon-btn" aria-label="全局搜索" :title="native ? '全局搜索' : '全局搜索（Ctrl / ⌘ + K）'" @click="openSearch">
            <Search :size="19" :stroke-width="1.8" />
          </button>
          <button type="button" class="icon-btn" :aria-label="theme === 'dark' ? '切换浅色模式' : '切换深色模式'"
            :title="theme === 'dark' ? '切换浅色模式' : '切换深色模式'" @click="toggleTheme">
            <Sun v-if="theme === 'dark'" :size="19" /><Moon v-else :size="18" />
          </button>
          <span class="top-divider" aria-hidden="true"></span>
          <component :is="route.name === 'home' ? RouterLink : 'span'" :to="route.name === 'home' ? '/profile' : undefined"
            class="topbar-avatar" :title="demoMode ? '本地档案' : user.email"
            :aria-label="route.name === 'home' ? `个人资料 · ${profileName}` : `当前账户 ${profileName}`">
            <ProfileAvatar :name="profileName" :account-id="user.id" :url="profileAvatar" :cloud="profileAvatarCloud" />
          </component>
      </TopNavigation>

      <main id="main-content" class="content-wrap" tabindex="-1">
        <p v-if="reminderAlert" class="status-success app-reminder" role="status">{{ reminderAlert }}</p>
        <p v-if="globalError" class="status-error" role="alert">{{ globalError }}</p>
        <div v-if="route.name === 'home' && backupNotice" class="panel flex flex-wrap items-center gap-2 p-3" role="status">
          <span class="status-error">{{ backupNotice.day }} 的云端自动备份尚未成功。</span>
          <RouterLink class="btn btn-quiet" :to="{name:'profile',hash:'#preferences'}">查看备份设置</RouterLink>
          <button type="button" class="btn btn-quiet" @click="dismissBackupWarning">关闭提示</button>
        </div>
        <RouterView v-if="route.name === 'archive-settings'" :key="activeArchiveId" />
        <PrivacyGate v-else-if="isLocked(route.name)" :key="[user.id,activeArchiveId,route.name].join()" :title="route.meta.title" />
        <RouterView v-else v-slot="{ Component }">
          <component :is="Component" :key="`${user.id}:${activeArchiveId}:${route.name === 'atlas' ? 'atlas-' + lockMask : route.name === 'smart-entry-edit' ? '/smart-entry' : route.name === 'social' ? route.name : route.path}`" />
        </RouterView>
      </main>
    </div>

    <SearchPalette v-if="searchOpen" @close="searchOpen = false" />
    <RecordSaveNotice />
    <SyncConflictDialog v-if="currentSyncConflict && !isLocked(currentSyncConflict.entity)" :key="currentSyncConflict.id" :decision="currentSyncConflict" />
    <p v-if="exitHint" class="app-exit-hint panel" role="status">{{ exitHint }}</p>
  </div>
</template>

<style scoped>
.app-reminder { position: fixed; z-index: 6; bottom: calc(12px + var(--sx-safe-bottom) + var(--bottom-action-inset, 0px)); right: calc(12px + var(--sx-safe-right));
  max-width: min(360px,calc(100vw - 32px)); white-space:pre-line; background:var(--surface); border:1px solid var(--line); box-shadow:var(--shadow); }
.topbar-avatar { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; flex: none; }
.app-exit-hint { position: fixed; z-index: 8; inset-inline: 0; width: fit-content; max-width: 90%;
  bottom: calc(22px + var(--sx-safe-bottom)); margin-inline: auto; padding: 9px 16px; }
</style>
