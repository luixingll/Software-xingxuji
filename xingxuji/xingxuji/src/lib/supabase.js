import { createClient } from '@supabase/supabase-js'
import { computed, shallowRef } from 'vue'
import { storeToRefs } from 'pinia'
import { appStore } from '../stores/appStore.js'
import { activeArchiveId } from '../repository/local/activeArchive.ts'
import { pinia, useAuthStore } from '../stores/accountStores.js'
import { publishTabEvent, startTabEvents } from './tabEvents.js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
export const supabaseUrl = url
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
export const demoMode = appStore.localArchive
const preferenceKey = 'xingxuji:remember'
const demoSessionKey = 'xingxuji:demo-session'
const bindingKey = 'xingxuji:cloud-binding'

export const cloudSite = import.meta.env.VITE_CLOUD_SITE_URL?.trim() ||
  (appStore.platform.web && !appStore.direct ? globalThis.window?.location?.origin ?? '' : '')
export let setupError = ''
const { session, expired: authExpired } = storeToRefs(useAuthStore(pinia))
export { authExpired }
const preview = shallowRef(false)
export const cloudBound = shallowRef(false)
const localUser = { id: 'demo', user_metadata: { display_name: '星旅人' } }
export const cloudUser = computed(() => session.value?.user ?? null)
export const user = computed(() => demoMode || preview.value ? localUser : cloudUser.value)
export const cloudAuthAvailable = Boolean(url && key && cloudSite)
let localCloudClient
let localClientProfile
let localRequests
let listener
let signingOut = false
let lastOwner

function authStorage() {
  return sessionStorage.getItem(preferenceKey) === 'no' ? sessionStorage : localStorage
}

const storage = {
  getItem: name => authStorage().getItem(name),
  setItem(name,value) {
    const target = authStorage()
    if (target === localStorage) sessionStorage.removeItem(name)
    target.setItem(name, value)
  },
  removeItem(name) {
    sessionStorage.removeItem(name)
    localStorage.removeItem(name)
  },
}

function connect(profile = '') {
  if (!url || !key) return null
  try {
    if (profile) localRequests = new AbortController()
    const signal = localRequests?.signal
    return createClient(url, key, {
      auth: {
        storage, persistSession: true, autoRefreshToken: !profile,
        ...(profile ? { storageKey: `xingxuji:archive-auth:${profile}` } : {}),
        detectSessionInUrl: !demoMode && globalThis.window?.location?.pathname !== '/reset-password',
        flowType: 'implicit',
      },
      ...(profile ? { global: { fetch: (input, options) => {
        const signals = [signal, options?.signal].filter(Boolean)
        return globalThis.fetch(input, { ...options, signal: signals.length > 1 ? AbortSignal.any(signals) : signal })
      } } } : {}),
    })
  } catch {
    setupError = 'Supabase 项目地址或公钥格式有误。'
    return null
  }
}

// Repository consumers only receive a cloud client in the web edition.
export const supabase = demoMode ? null : connect()

function listen(client) {
  if (listener) return
  listener = client.auth.onAuthStateChange((event, current) => {
    if (event === 'PASSWORD_RECOVERY') return
    const owner = session.value?.user?.id
    if (owner || current?.user?.id) lastOwner = current?.user?.id ?? owner
    if (event === 'SIGNED_OUT' && owner && !signingOut && !demoMode) {
      authExpired.value = true
    }
    if (current) authExpired.value = false
    session.value = current
  }).data?.subscription ?? true
}

export function setProfileTabHandler(refreshProfile) {
  if (demoMode || !supabase) return () => {}
  return startTabEvents(event => {
    const owner = session.value?.user?.id ?? lastOwner
    if (!owner || event.owner !== owner) return
    if (event.type === 'profile') { if (session.value) refreshProfile(); return }
    authExpired.value = event.type === 'expired'
    const key = supabase.auth.storageKey
    if (key) storage.removeItem(key)
    session.value = null
  })
}

export function disposeAuth() {
  listener?.unsubscribe?.()
  listener = undefined
}

export function suspendArchiveCloud() {
  if (!demoMode) return
  localRequests?.abort()
  localRequests = undefined
  void localCloudClient?.auth.stopAutoRefresh()
  listener?.unsubscribe?.()
  localCloudClient = undefined
  localClientProfile = undefined
  listener = undefined
  session.value = null
}

export async function archiveCloudSession() {
  if (!demoMode || !cloudAuthAvailable || !activeArchiveId.value) throw new Error('云同步账号暂不可用。')
  const profile = activeArchiveId.value
  const client = archiveClient()
  const { data, error } = await client.auth.getSession()
  if (profile !== activeArchiveId.value || client !== localCloudClient) throw new Error('当前档案已切换。')
  if (error || !data.session) throw new Error('请重新登录云同步账号。')
  session.value = data.session
  return { client, user: data.session.user, session: data.session }
}

function archiveClient() {
  const profile = activeArchiveId.value
  if (localClientProfile !== profile) suspendArchiveCloud()
  localClientProfile = profile
  return localCloudClient ??= connect(profile)
}

export async function initializeAuth() {
  if (demoMode) {
    cloudBound.value = Boolean(localStorage.getItem(bindingKey))
    return
  }
  if (!supabase) return
  listen(supabase)
  if (window.location.pathname === '/login') {
    const params = new URLSearchParams(window.location.hash.slice(1))
    const token = params.get('token_hash')
    if (params.get('type') === 'email' && token) {
      window.history.replaceState(window.history.state, '', '/login')
      if (/^[A-Za-z0-9_-]{32,256}$/.test(token)) {
        const result = await supabase.auth.verifyOtp({ token_hash: token, type: 'email' })
        if (result.data?.session) {
          session.value = result.data.session
          return
        }
      }
    }
  }
  const { data, error } = await supabase.auth.getSession()
  if (error) authExpired.value = true
  session.value = error ? null : data.session
}

// Kept for component fixtures. Web route access is gated by cloudUser.
export function enterDemo() {
  if (import.meta.env.DEV && !supabase) {
    sessionStorage.setItem(demoSessionKey, 'true')
    preview.value = true
  }
}

export async function authenticate({ email, password, remember = true, register }) {
  if (demoMode && !cloudAuthAvailable) throw new Error('云端账号暂不可用。')
  const client = demoMode ? archiveClient() : supabase
  if (!client) throw new Error(setupError || '云端账号暂不可用。')
  sessionStorage.setItem(preferenceKey, remember ? 'yes' : 'no')
  const credentials = { email: email.trim(), password }
  const response = register
    ? await client.auth.signUp({
        ...credentials, options: { emailRedirectTo: new URL('/login', cloudSite).href },
      })
    : await client.auth.signInWithPassword(credentials)
  if (response.error) throw response.error
  if (response.data.session) {
    authExpired.value = false
    session.value = response.data.session
    if (demoMode) {
      localStorage.setItem(bindingKey, response.data.session.user.id)
      cloudBound.value = true
    }
  }
  return { awaitingConfirmation: register && !response.data.session }
}

export async function signOut() {
  const { clearDashboardSnapshot } = await import('./dashboardCache.js')
  clearDashboardSnapshot()
  const client = demoMode ? localCloudClient ?? (cloudBound.value && activeArchiveId.value ? archiveClient() : null) : supabase
  const owner = session.value?.user?.id
  signingOut = true
  try {
    if (client) {
      const { error } = await client.auth.signOut({ scope: 'local' })
      if (error) throw error
    }
  } finally { signingOut = false }
  if (!demoMode && owner) publishTabEvent('sign-out', owner)
  sessionStorage.removeItem(demoSessionKey)
  if (demoMode) localStorage.removeItem(bindingKey)
  cloudBound.value = false
  preview.value = false
  session.value = null
  authExpired.value = false
  if (demoMode) {
    suspendArchiveCloud()
    window.dispatchEvent(new Event('xingxuji:notification-binding'))
    window.dispatchEvent(new Event('xingxuji:imagekit-change'))
  }
}

export function createRecoveryClient() {
  if (!cloudAuthAvailable) throw new Error('云端账号暂不可用。')
  return createClient(url, key, {
    auth: { storageKey: 'xingxuji:recovery-session', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

export async function updateAccount(attributes) {
  const owner = user.value?.id
  if (!supabase || !owner) throw new Error('请登录账号后操作。')
  const { data, error } = await supabase.auth.updateUser(attributes)
  if (error) throw error
  if (session.value?.user.id === owner && data.user?.id === owner) session.value = { ...session.value, user: data.user }
  return data.user
}

export async function requestPasswordCode() {
  if (!supabase || !user.value) throw new Error('请登录账号后操作。')
  const { error } = await supabase.auth.reauthenticate()
  if (error) throw error
}
