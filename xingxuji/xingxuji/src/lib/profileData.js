import { readArchive, writeArchive } from './archiveStorage.js'
import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { pinia, useProfileStore } from '../stores/accountStores.js'
import { cloudUser, setProfileTabHandler, supabase, user } from './supabase.js'
import { publishTabEvent } from './tabEvents.js'
import { formatDuration } from '../utils/format.js'
import { AVATAR_MAX_BYTES, readLocalAvatar, saveLocalAvatar } from './avatarImage.js'
import { newImageKitPhotoId } from './imageKitIdentity.js'
import { queueWebAvatar, resolveImageKitAvatar, supersedeWebAvatar, uploadImageKitAvatar } from './imageKitPhotos.js'
import { localActiveRecordCount } from './data.js'
import { fetchWishlist } from './wishlistData.js'
import { activeArchiveId, localArchiveReady, localRepository, migrateLegacyProfileAvatar, patchLocalProfile } from '../repository/local/index.ts'
import { archiveProfileBinding } from '../repository/local/sync.ts'

const storageKey = id => `xingxuji:profile:${id}`
const storedFields = 'id,nickname,avatar_url,avatar_file_id,bio,motto,birthday,birthday_calendar,location,theme,duration_mode,registered_at,created_at,updated_at'
const { profile: accountProfile, loading: profileLoading, error: profileError } = storeToRefs(useProfileStore(pinia))
export { accountProfile, profileLoading, profileError }
export const profileThemePreview = ref(null)
const quickPreview = ref(null)
const initialTheme = readInitialTheme()
export const profileTheme = computed(() => quickPreview.value ?? profileThemePreview.value ?? accountProfile.value?.theme ?? initialTheme)
export const profileName = computed(() => accountProfile.value?.nickname || user.value?.email?.split('@')[0] || '星旅人')
const boundProfile = computed(() => archiveProfileBinding.value?.profile === activeArchiveId.value ? archiveProfileBinding.value : null)
const useBoundAvatar = computed(() => {
  const bound = boundProfile.value
  return Boolean(bound?.identity && accountProfile.value?.avatar_sync_owner !== bound.account)
})
export const profileAvatarCloud = computed(() => Boolean(supabase || useBoundAvatar.value))
const avatarSpec = computed(() => {
  const row = accountProfile.value
  if (!supabase && !cloudUser.value) return { path:row?.avatar_local_path,cacheOnly:true }
  if (useBoundAvatar.value) {
    const { avatar:url, fileId } = boundProfile.value.identity
    return { url, fileId, owner:boundProfile.value.account, path:row?.avatar_local_path }
  }
  return { url:row?.avatar_url, fileId:row?.avatar_file_id, owner:boundProfile.value?.account ?? (supabase ? user.value?.id : row?.avatar_cloud_owner),
    path:row?.avatar_local_path, cacheOnly:!supabase && !boundProfile.value }
})
export const profileAvatar = ref('')
export const profileHasAvatar = computed(() => Boolean(avatarSpec.value.path || avatarSpec.value.url))
export const profileRegisteredAt = computed(() => {
  if (supabase) return accountProfile.value?.registered_at ?? accountProfile.value?.created_at ?? user.value?.created_at
  return cloudUser.value ? boundProfile.value?.identity?.registeredAt ?? cloudUser.value.created_at : accountProfile.value?.created_at
})

export async function loadProfileAvatar(original=false, signal, options={}) {
  const { url,fileId,owner,path,cacheOnly } = avatarSpec.value
  const local = async () => {
    const blob = await readLocalAvatar(path,activeArchiveId.value).catch(() => null)
    return blob && !signal?.aborted ? URL.createObjectURL(blob) : ''
  }
  if (original && path && (!url || url.endsWith('/'+path.split('/').at(-1)))) {
    const source = await local()
    if (source) return source
  }
  if (url && fileId && owner) {
    const source = await resolveImageKitAvatar(url,owner,{ original,signal,cacheOnly:cacheOnly || options.cacheOnly }).catch(() => '')
    if (source) return source
  } else if (url && /^https:\/\//.test(url) && !cacheOnly && !options.cacheOnly) return url
  return local()
}
export const profileDurationMode = computed(() => accountProfile.value?.duration_mode ?? 'smart')
export const formatAccountDuration = seconds => formatDuration(seconds, profileDurationMode.value).text
let loadVersion = 0
let writes = Promise.resolve()

function readInitialTheme() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function checked({ data, error }) {
  if (error) throw new Error(error.message)
  return data
}

async function localProfile(id) {
  if (activeArchiveId.value) await migrateLegacyProfileAvatar(activeArchiveId.value)
  const stored = readArchive(storageKey(id))
  if (stored) return JSON.parse(stored)
  const timestamp = new Date().toISOString()
  const row = { id, theme: initialTheme,
    duration_mode: 'smart', created_at: timestamp, updated_at: timestamp }
  await writeArchive(storageKey(id), JSON.stringify(row))
  return row
}

export async function loadProfile() {
  const id = user.value?.id
  if (!id) return
  const version = ++loadVersion
  if (accountProfile.value?.id !== id) profileLoading.value = true
  try {
    const row = supabase
      ? checked(await supabase.from('profiles').select(storedFields).eq('id', id).single())
      : await localProfile(id)
    if (version === loadVersion && user.value?.id === id) {
      accountProfile.value = row
      profileError.value = ''
    }
  } catch {
    if (version === loadVersion) profileError.value = '资料同步失败，本地内容不受影响'
  } finally {
    if (version === loadVersion) profileLoading.value = false
  }
}

export function startProfileSync() {
  let channel
  const stopAvatar = watch([() => activeArchiveId.value, () => JSON.stringify(avatarSpec.value)], async (_, __, onCleanup) => {
    const controller = new AbortController()
    let source = ''
    onCleanup(() => { controller.abort(); if (source.startsWith('blob:')) URL.revokeObjectURL(source) })
    profileAvatar.value = ''
    source = await loadProfileAvatar(false,controller.signal)
    if (!controller.signal.aborted) profileAvatar.value = source
    else if (source.startsWith('blob:')) URL.revokeObjectURL(source)
  }, { immediate:true })
  const stop = watch([() => user.value?.id, activeArchiveId], ([id]) => {
    loadVersion++
    accountProfile.value = null
    profileLoading.value = false
    profileError.value = ''
    profileThemePreview.value = null
    quickPreview.value = null
    void loadProfile()
    if (channel) void supabase.removeChannel(channel)
    channel = id && supabase?.channel && typeof window.WebSocket === 'function' ? supabase.channel('profile:' + id)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${id}` },
        ({ new: row }) => {
          if (user.value?.id === id && Date.parse(row.updated_at) > Date.parse(accountProfile.value?.updated_at ?? ''))
            accountProfile.value = row
        }).subscribe() : undefined
  }, { immediate: true })
  const refresh = () => { void loadProfile() }
  const stopTabs = setProfileTabHandler(refresh)
  window.addEventListener('xingxuji:archive', refresh)
  return () => {
    stop()
    stopAvatar()
    loadVersion++
    stopTabs()
    if (channel) void supabase.removeChannel(channel)
    window.removeEventListener('xingxuji:archive', refresh)
  }
}

export function patchProfile(patch, editVersion) {
  const id = user.value?.id
  const archiveId = activeArchiveId.value
  const run = writes.catch(() => {}).then(async () => {
    if (!id || user.value?.id !== id || archiveId !== activeArchiveId.value) throw new Error('当前档案已变更，请重新打开个人资料。')
    if (supabase && !accountProfile.value) await loadProfile()
    const previous = accountProfile.value ?? (supabase ? null : await localProfile(id))
    if (!previous) throw new Error('暂时无法读取个人资料。')
    const expected = previous.updated_at
    accountProfile.value = { ...previous, ...patch }
    let row
    try {
      if (supabase) {
        if (Object.hasOwn(patch,'avatar_url')) await supersedeWebAvatar(id)
        const query = supabase.from('profiles').update(patch).eq('id', id)
        row = checked(await (expected ? query.eq('updated_at', expected) : query).select(storedFields).maybeSingle())
        if (!row) throw new Error('记录已在别处更新，请刷新后重试。')
      } else if (archiveId) {
        row = await patchLocalProfile(archiveId,patch,editVersion ?? expected)
      } else {
        row = { ...previous, ...patch, updated_at: new Date().toISOString() }
        await writeArchive(storageKey(id), JSON.stringify(row))
      }
    } catch (error) {
      if (user.value?.id === id && activeArchiveId.value === archiveId) accountProfile.value = previous
      if (!supabase) throw new Error('保存失败，请重试。', { cause: error })
      throw error
    }
    if (user.value?.id === id) {
      loadVersion++
      accountProfile.value = row
      profileLoading.value = false
      profileError.value = ''
      if (supabase) publishTabEvent('profile', id)
    }
    return row
  })
  writes = run
  return run
}

export async function toggleProfileTheme() {
  if (quickPreview.value) return
  const theme = profileTheme.value === 'dark' ? 'light' : 'dark'
  quickPreview.value = theme
  try { await patchProfile({ theme }) }
  finally { quickPreview.value = null }
}

export async function uploadAvatar(blob) {
  const id = user.value?.id
  if (!id) throw new Error('请先登录。')
  if (!blob?.size || blob.size > AVATAR_MAX_BYTES || blob.type !== 'image/webp') {
    throw new Error('头像需为 100 KB 以内的 WebP。')
  }
  const assetId = newImageKitPhotoId()
  if (!supabase) return { avatar_local_path:await saveLocalAvatar(activeArchiveId.value,assetId,blob),avatar_url:null,avatar_file_id:null }
  try {
    const asset = await uploadImageKitAvatar(supabase,id,assetId,blob)
    return { avatar_url:asset.url,avatar_file_id:asset.fileId }
  } catch (error) {
    if (error.status >= 400 && error.status < 500 && error.status !== 429) throw error
    await queueWebAvatar(id,assetId,blob,accountProfile.value?.updated_at)
    return null
  }
}

export async function getProfileRecordCount() {
  if (supabase) return Number(checked(await supabase.rpc('profile_record_count')))
  if (localArchiveReady()) {
    const totals = await localRepository.statSummary()
    return Object.entries(totals).reduce((sum,[module,value]) =>
      ['diary_entry','wishlist_logs','contacts'].includes(module) ? sum : sum + Number(value.count),0)
  }
  const wishes = await fetchWishlist()
  return localActiveRecordCount() + wishes.stats.total - (wishes.groups.archived?.total ?? 0)
}
