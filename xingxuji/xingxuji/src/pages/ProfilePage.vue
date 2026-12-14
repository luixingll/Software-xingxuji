<script setup>
import PrivacySettings from '../components/settings/PrivacySettings.vue'
import { lockedBackup, lockMask } from '../lib/privacy.js'
import NotifySettingsEntry from '../components/NotifySettingsEntry.vue'
import ImageKitSettings from '../components/settings/ImageKitSettings.vue'
import WebRecordTrash from '../components/settings/WebRecordTrash.vue'
import WebEntryCard from '../components/settings/WebEntryCard.vue'
import { Camera, ImagePlus, Moon, RotateCcw, Sun, X } from 'lucide-vue-next'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import ProfileAvatar from '../components/profile/ProfileAvatar.vue'
import PasswordDialog from '../components/profile/PasswordDialog.vue'
import DatePickerWithCalendar from '../components/DatePickerWithCalendar.vue'
import { compressAvatar } from '../lib/avatarImage.js'
import { localDate } from '../lib/dates.js'
import { loadProfileAvatar, profileAvatarCloud, profileHasAvatar, profileRegisteredAt } from '../lib/profileData.js'
import Lightbox from '../components/records/Lightbox.vue'
import { archiveProfileBinding, refreshArchiveProfile } from '../repository/local/sync.ts'
import { isNativePlatform } from '../utils/platform.ts'
import { charCount, profileFields, registrationDays, validateProfile } from '../lib/profile.js'
import { accountProfile, getProfileRecordCount, loadProfile, patchProfile, profileAvatar, profileError, profileLoading,
  profileName, profileThemePreview, uploadAvatar } from '../repository/index.ts'
import { accountIsCloud as supabase, activeArchiveId, cloudAuthAvailable, cloudUser, signOut, updateAccount, user } from '../repository/index.ts'
import { startTaskClock } from '../lib/taskClock.js'
import { formatDuration } from '../utils/format.js'
import './profile.css'

const WebBackupDialog = defineAsyncComponent(() => import('../components/WebBackupDialog.vue'))
const backupOpen = ref(false)

function suggestedNickname() {
  const prefix = user.value?.email?.split('@')[0] ?? ''
  return charCount(prefix) >= 2 && charCount(prefix) <= 20 ? prefix : ''
}

const today = ref(localDate())
const draft = reactive(profileFields(accountProfile.value ?? {}, suggestedNickname()))
const baseline = ref(null)
const avatarChoice = shallowRef(null)
const viewAvatar = ref(false)
const avatarDialog = ref(null)
const avatarFile = ref(null)
const processing = ref(false)
const showPasswordDialog = ref(false)
const logoutDialog = ref(null)
const loggingOut = ref(false)
const logoutError = ref('')
const saving = ref(false)
const accountNotice = ref('')
const notice = ref('')
const error = ref('')
const avatarError = ref('')
const recordCount = ref(null)
const countError = ref('')
const keyboardInset = ref(0)
let editVersion
let noticeTimer
let stopClock
let disposed = false

const owner = computed(() => user.value?.id ?? '')
const native = isNativePlatform()
const syncEnabled = computed(() => Boolean(cloudUser.value && activeArchiveId.value && archiveProfileBinding.value?.profile === activeArchiveId.value))
const cloudNickname = computed(()=>normCloudName(cloudUser.value))
const normCloudName = account => account?.user_metadata?.nickname || account?.user_metadata?.display_name
  || account?.email?.split('@')[0] || profileName.value

async function logout() {
  if (loggingOut.value) return
  loggingOut.value=true
  logoutError.value=''
  try { await signOut(); logoutDialog.value.close(); accountNotice.value='已退出登录，本地记录已保留。' }
  catch { logoutError.value='暂时无法退出登录，请重试。' }
  finally { loggingOut.value=false }
}
const days = computed(() => registrationDays(profileRegisteredAt.value, today.value))
const issues = computed(() => validateProfile(draft, today.value))
const sameValue = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b)
const edited = computed(() => baseline.value && Object.keys(draft).some(key => !sameValue(draft[key], baseline.value[key])))
const syncPending = computed(() => Boolean(supabase && accountProfile.value?.nickname
  && user.value?.user_metadata?.nickname !== accountProfile.value.nickname))
const dirty = computed(() => Boolean(edited.value || avatarChoice.value || syncPending.value))
const disabled = computed(() => !dirty.value || Object.keys(issues.value).length > 0 || !baseline.value || saving.value || processing.value)
const avatarUrl = computed(() => avatarChoice.value?.kind === 'default' ? '' : avatarChoice.value?.preview ?? profileAvatar.value)

watch(accountProfile, row => {
  if (!row) return
  const next = profileFields(row, suggestedNickname())
  if (!edited.value) editVersion = row.updated_at
  for (const key of Object.keys(next)) {
    if (!baseline.value || sameValue(draft[key], baseline.value[key])) draft[key] = next[key]
  }
  baseline.value = next
}, { immediate: true })

watch([() => draft.theme, baseline], () => {
  profileThemePreview.value = baseline.value && draft.theme !== baseline.value.theme ? draft.theme : null
})

async function loadCount() {
  countError.value = ''
  try { recordCount.value = await getProfileRecordCount() }
  catch (cause) { countError.value = `暂时无法读取记录总数。 ${cause.message}` }
}

function resizeFooter() {
  const viewport = window.visualViewport
  keyboardInset.value = viewport ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop) : 0
}

onMounted(() => {
  if (supabase || (!accountProfile.value && !profileLoading.value)) void loadProfile()
  if (native) void refreshArchiveProfile().catch(() => {})
  void loadCount()
  stopClock = startTaskClock(value => { today.value = value })
  window.visualViewport?.addEventListener('resize', resizeFooter)
  window.visualViewport?.addEventListener('scroll', resizeFooter)
})

onBeforeUnmount(() => {
  disposed = true
  stopClock?.()
  clearTimeout(noticeTimer)
  profileThemePreview.value = null
  window.visualViewport?.removeEventListener('resize', resizeFooter)
  window.visualViewport?.removeEventListener('scroll', resizeFooter)
  releasePreview()
})

function releasePreview() {
  if (avatarChoice.value?.preview) URL.revokeObjectURL(avatarChoice.value.preview)
}

function showAvatar() {
  avatarError.value = ''
  avatarDialog.value.showModal()
}

function chooseDefault() {
  releasePreview()
  avatarChoice.value = profileHasAvatar.value ? { kind: 'default' } : null
  avatarDialog.value.close()
}

async function selectAvatar(event) {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file || processing.value) return
  processing.value = true
  avatarError.value = ''
  try {
    const blob = await compressAvatar(file)
    if (disposed) return
    releasePreview()
    avatarChoice.value = { kind: 'upload', blob, preview: URL.createObjectURL(blob) }
    avatarDialog.value.close()
  } catch (cause) { avatarError.value = cause.message }
  finally { processing.value = false }
}

async function save() {
  if (disabled.value) return
  saving.value = true
  error.value = ''
  notice.value = ''
  clearTimeout(noticeTimer)
  const id = owner.value
  const name = draft.nickname.trim()
  const clean = { ...draft, nickname: name, birthday: draft.birthday || null }
  const patch = {}
  for (const [field, value] of Object.entries(clean)) {
    const oldValue = field === 'birthday' ? baseline.value.birthday || null : baseline.value[field]
    if (!sameValue(value, oldValue)) patch[field] = value
  }
  if (accountProfile.value?.nickname !== name) patch.nickname = name
  const submittedVersion = editVersion
  try {
    if (avatarChoice.value?.kind === 'upload') {
      try {
        const avatarPatch = await uploadAvatar(avatarChoice.value.blob)
        if (!avatarPatch) {
          releasePreview()
          avatarChoice.value = null
          notice.value = '头像上传失败，已保存本地，稍后自动补传'
          return
        }
        Object.assign(patch,avatarPatch)
      }
      catch (cause) {
        releasePreview()
        avatarChoice.value = { kind: 'upload', blob: avatarChoice.value.blob }
        throw new Error('头像上传失败，请稍后重试。',{ cause })
      }
    } else if (avatarChoice.value?.kind === 'default') {
      Object.assign(patch,{ avatar_url:null,avatar_file_id:null })
      if (!supabase) patch.avatar_local_path = null
    }
    if (user.value?.id !== id) throw new Error('登录状态已变更，请重新打开个人资料。')
    const row = Object.keys(patch).length ? await patchProfile(patch, submittedVersion) : accountProfile.value
    const next = profileFields(row, suggestedNickname())
    Object.assign(draft, next)
    baseline.value = next
    editVersion = row.updated_at
    releasePreview()
    avatarChoice.value = null
    if (user.value?.id !== id) throw new Error('登录状态已变更，请重新打开个人资料。')
    if (supabase && user.value?.user_metadata?.nickname !== name) {
      try { await updateAccount({ data: { nickname: name } }) }
      catch (cause) {
        throw new Error(`资料已保存，昵称暂时无法同步到账户认证信息。请重试保存。 ${cause.message}`)
      }
    }
    if (!disposed) {
      notice.value = '资料已保存'
      noticeTimer = setTimeout(() => { notice.value = '' }, 2000)
    }
  } catch (cause) { error.value = cause.message }
  finally { saving.value = false }
}
</script>

<template>
  <section class="profile-page" aria-labelledby="profile-heading">
    <header class="page-heading profile-heading">
      <h1 id="profile-heading">个人资料</h1>
    </header>
    <div class="panel profile-banner overflow-hidden">
      <button class="profile-avatar-button profile-touch" type="button" aria-label="更换头像"
        :disabled="!baseline || saving || processing" @click="showAvatar">
        <ProfileAvatar :name="profileName" :account-id="owner" :url="avatarUrl" :cloud="profileAvatarCloud" />
        <span class="profile-avatar-camera"><Camera :size="15" aria-hidden="true" /></span>
      </button>
      <div class="min-w-0">
        <h2>{{ profileName }}</h2>
        <p class="muted tabular-nums">{{ days == null ? '注册天数 —' : `注册第 ${days} 天` }}</p>
      </div>
    </div>
    <p v-if="profileLoading" class="muted" role="status">正在读取资料…</p>
    <div v-if="profileError" class="flex flex-wrap gap-2 items-center">
      <p class="status-error" role="alert">{{ profileError }}</p>
      <button type="button" class="btn btn-quiet profile-touch" @click="loadProfile">重试</button>
    </div>

    <form class="profile-form" @submit.prevent="save">
      <fieldset class="panel profile-section" :disabled="!baseline || saving" aria-labelledby="profile-basic-heading">
        <h2 id="profile-basic-heading">基本资料</h2>
        <div class="profile-fields-grid">
          <label class="field">昵称
            <input v-model="draft.nickname" type="text" autocomplete="nickname" required :aria-invalid="Boolean(issues.nickname)" />
            <small class="muted tabular-nums">{{ charCount(draft.nickname.trim()) }} / 20</small>
            <span v-if="issues.nickname && (dirty || draft.nickname)" class="status-error">{{ issues.nickname }}</span>
          </label>
          <label class="field">所在地
            <input v-model="draft.location" type="text" autocomplete="address-level2" :aria-invalid="Boolean(issues.location)" />
            <span v-if="issues.location" class="status-error">{{ issues.location }}</span>
          </label>
          <label class="field profile-field-wide">个人简介
            <textarea v-model="draft.bio" rows="3" class="field" :aria-invalid="Boolean(issues.bio)"></textarea>
            <small class="muted tabular-nums">{{ charCount(draft.bio) }} / 200</small>
            <span v-if="issues.bio" class="status-error">{{ issues.bio }}</span>
          </label>
          <label class="field">一句话签名
            <input v-model="draft.motto" type="text" :aria-invalid="Boolean(issues.motto)" />
            <small class="muted tabular-nums">{{ charCount(draft.motto) }} / 40</small>
            <span v-if="issues.motto" class="status-error">{{ issues.motto }}</span>
          </label>
          <div class="field">
            <DatePickerWithCalendar v-model="draft.birthday" v-model:details="draft.birthday_calendar" label="生日（选填）"
              :max="today" :today="today" yearly month-day />
            <span v-if="issues.birthday" class="status-error">{{ issues.birthday }}</span>
          </div>
        </div>
      </fieldset>

      <fieldset id="preferences" class="panel profile-section" :disabled="!baseline || saving" aria-labelledby="profile-preferences-heading">
        <h2 id="profile-preferences-heading">偏好设置</h2>
        <div class="profile-fields-grid">
          <fieldset class="profile-options">
            <legend>主题</legend>
            <div class="flex flex-wrap gap-2">
              <label class="profile-option profile-touch"><input v-model="draft.theme" type="radio" name="profile-theme" value="light" /> <Sun :size="16" /> 浅色</label>
              <label class="profile-option profile-touch"><input v-model="draft.theme" type="radio" name="profile-theme" value="dark" /> <Moon :size="16" /> 深色</label>
            </div>
          </fieldset>
          <fieldset class="profile-options">
            <legend>时长显示</legend>
            <div class="flex flex-wrap gap-2">
              <label class="profile-option profile-touch"><input v-model="draft.duration_mode" type="radio" name="profile-duration" value="smart" /> 智能</label>
              <label class="profile-option profile-touch"><input v-model="draft.duration_mode" type="radio" name="profile-duration" value="hm" /> 始终时分</label>
            </div>
            <p class="muted tabular-nums profile-example">{{ formatDuration(2880, draft.duration_mode).text }} / {{ formatDuration(12300, draft.duration_mode).text }}</p>
          </fieldset>
        </div>
        <p class="muted">{{ supabase ? '两项偏好保存在账号中，登录后在各设备生效。' : '两项偏好保存在本地档案。' }}</p>
      </fieldset>

      <NotifySettingsEntry v-if="supabase" />
      <section v-if="supabase" class="panel profile-section" aria-label="数据备份">
        <h2>数据备份</h2>
        <button type="button" class="btn btn-quiet justify-self-start" :disabled="lockedBackup" @click="backupOpen=true">数据备份与恢复</button>
      </section>
      <ImageKitSettings v-if="supabase" />
      <WebRecordTrash v-if="supabase" :key="lockMask" />
      <p v-if="supabase && lockedBackup" class="muted">请在下方隐私设置中解锁后使用备份与恢复。</p>
      <section class="panel profile-section" aria-labelledby="profile-account-heading">
        <header class="profile-account-header">
          <h2 id="profile-account-heading">{{ supabase ? '账号' : '本地档案' }}</h2>
          <div v-if="!supabase && cloudUser" class="flex items-center justify-end gap-2 flex-wrap">
            <span class="muted">{{ cloudNickname }}</span>
            <button class="btn btn-quiet profile-touch" type="button" @click="logoutError='';logoutDialog.showModal()">退出登录</button>
          </div>
          <RouterLink v-else-if="!supabase && cloudAuthAvailable" class="btn btn-quiet profile-touch"
            :to="{ name: 'login', query: { from: 'profile' } }">登录</RouterLink>
        </header>
        <label v-if="supabase" class="field">邮箱<input :value="user?.email ?? ''" type="email" readonly /></label>
        <dl class="profile-account-stats tabular-nums">
          <div><dt class="muted">注册天数</dt><dd>{{ days ?? '—' }}</dd></div>
          <div><dt class="muted">记录总数</dt><dd>{{ recordCount ?? '—' }}</dd></div>
        </dl>
        <p v-if="countError" class="status-error" role="alert">{{ countError }}
          <button type="button" class="btn btn-quiet profile-touch" @click="loadCount">重试</button>
        </p>
        <button v-if="supabase" class="btn btn-quiet profile-touch justify-self-start" type="button" :disabled="saving" @click="showPasswordDialog = true">修改密码</button>
        <p v-if="accountNotice" class="status-success" role="status">{{ accountNotice }}</p>
      </section>

      <WebEntryCard v-if="native" :signed-in="Boolean(cloudUser)" :sync-enabled="syncEnabled" />

      <footer class="profile-save-bar" :style="{ '--profile-inset': `${keyboardInset}px` }">
        <p v-if="error" class="status-error" role="alert">{{ error }}</p>
        <p v-else-if="notice" class="status-success" role="status">{{ notice }}</p>
        <p v-else-if="dirty && Object.keys(issues).length" class="muted">请检查表单中标出的字段。</p>
        <p v-else-if="syncPending && !edited && !avatarChoice" class="muted">昵称待同步</p>
        <p v-else-if="dirty" class="muted">有未保存的改动</p>
        <button type="submit" class="btn profile-touch" :class="disabled ? 'btn-quiet' : 'btn-primary'" :disabled="disabled">
          {{ saving ? '正在保存…' : '保存资料' }}
        </button>
      </footer>
    </form>
    <PrivacySettings v-if="supabase" :key="user.id" />
  </section>
  <WebBackupDialog v-if="backupOpen && !lockedBackup" @close="backupOpen=false" />

  <dialog ref="avatarDialog" class="panel profile-dialog" aria-labelledby="profile-avatar-title" @cancel="processing && $event.preventDefault()">
    <header class="profile-dialog-heading">
      <h2 id="profile-avatar-title">头像</h2>
      <button class="btn btn-quiet profile-touch" type="button" aria-label="关闭头像设置" :disabled="processing" @click="avatarDialog.close()"><X :size="18" /></button>
    </header>
    <p class="muted">从图片中央裁成正方形。</p>
    <input ref="avatarFile" hidden type="file" accept="image/*" @change="selectAvatar" />
    <div class="flex flex-wrap gap-2">
      <button class="btn btn-primary profile-touch" type="button" :disabled="processing" @click="avatarFile.click()"><ImagePlus :size="17" /> {{ processing ? '正在处理…' : '上传新头像' }}</button>
      <button class="btn btn-quiet profile-touch" type="button" :disabled="processing" @click="chooseDefault"><RotateCcw :size="16" /> 使用默认</button>
      <button v-if="profileAvatar" class="btn btn-quiet profile-touch" type="button" @click="avatarDialog.close(); viewAvatar = true">查看头像</button>
    </div>
    <p v-if="avatarError" class="status-error" role="alert">{{ avatarError }}</p>
  </dialog>
  <Lightbox v-if="viewAvatar" :images="[{ url:profileAvatar,loadOriginal:(signal,options) => loadProfileAvatar(true,signal,options) }]" :index="0" @close="viewAvatar = false" />
  <dialog v-if="!supabase" ref="logoutDialog" class="panel profile-dialog" aria-labelledby="profile-logout-title" @cancel="loggingOut && $event.preventDefault()">
    <h2 id="profile-logout-title">退出登录？</h2>
    <p>退出后将停止云端同步，本地记录全部保留。云端数据仍在账号内，重新登录可继续同步。</p>
    <p v-if="logoutError" class="status-error" role="alert">{{ logoutError }}</p>
    <div class="flex justify-end gap-2">
      <button type="button" class="btn btn-quiet" :disabled="loggingOut" autofocus @click="logoutDialog.close()">取消</button>
      <button type="button" class="btn btn-primary" :disabled="loggingOut" @click="logout">退出登录</button>
    </div>
  </dialog>
  <PasswordDialog v-if="showPasswordDialog" @close="showPasswordDialog = false"
    @saved="showPasswordDialog = false; accountNotice = '密码已修改。'" />
</template>
