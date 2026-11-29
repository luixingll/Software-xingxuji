import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { RECORD_TIME_ZONE } from '../../lib/dates.js'
import { cleanDiary, diaryDraft, diaryHasContent } from '../../lib/diary.js'
import { clearDiaryDraft, DiaryConflictError, fetchDiaryDay, readDiaryDraft, saveDiaryDay, storeDiaryDraft } from '../../repository/index.ts'
import { accountIsCloud as supabase, user } from '../../repository/index.ts'

export const DIARY_AUTOSAVE_MS = 1000
const timestamp = new Intl.DateTimeFormat('zh-CN', { timeZone: RECORD_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

function fieldsMatch(first, second) {
  return JSON.stringify(cleanDiary(first)) === JSON.stringify(cleanDiary(second))
}

export function useDiaryAutosave({ day, entry, calendar, remoteAvailable, uploader, photosBusy, onSaved }) {
  const owner = user.value?.id ?? 'demo'
  const token = crypto.randomUUID()
  let recovered = readDiaryDraft(day, owner)
  if (entry && recovered?.id === entry.id) {
    try {
      if (fieldsMatch(entry, recovered.fields)) {
        clearDiaryDraft(day, recovered.token, owner)
        recovered = null
      }
    } catch { /* Keep the recoverable copy if it cannot be cleared. */ }
  }

  const id = recovered?.id ?? entry?.id ?? crypto.randomUUID()
  const draft = reactive(diaryDraft(recovered?.fields ?? entry ?? { title: day, calendar_date: calendar }))
  const initialImages = draft.images
  const dirty = ref(Boolean(recovered))
  const conflict = ref(Boolean(recovered && remoteAvailable
    && (recovered.updatedAt !== (entry?.updated_at ?? null) || entry && recovered.id !== entry.id)))
  const busy = ref(false)
  const error = ref('')
  const storageError = ref('')
  const status = ref(recovered ? '已恢复本机草稿' : entry ? `已保存 ${timestamp.format(new Date(entry.updated_at))}` : '')
  let updatedAt = recovered?.updatedAt ?? entry?.updated_at ?? null
  let revision = 0
  let lastChange = Date.now()
  let timer
  let disposed = false
  let discarded = false

  function checkpoint() {
    if (!dirty.value || discarded) return
    try {
      storeDiaryDraft(day, { token, id, updatedAt, fields: diaryDraft(draft) }, owner)
      storageError.value = ''
    } catch { storageError.value = '本机空间不足，请点保存同步草稿。' }
  }

  function schedule() {
    clearTimeout(timer)
    if (!dirty.value || conflict.value || disposed || discarded) return
    timer = setTimeout(() => { void save() }, Math.max(0, DIARY_AUTOSAVE_MS - (Date.now() - lastChange)))
  }

  function finishRevision(saved, version) {
    updatedAt = saved?.updated_at ?? updatedAt
    if (revision === version) {
      dirty.value = false
      try { clearDiaryDraft(day, token, owner); storageError.value = '' } catch { /* A saved version can be matched on reopen. */ }
    } else {
      checkpoint()
      schedule()
    }
    if (saved) {
      status.value = `已保存 ${timestamp.format(new Date(saved.updated_at))}`
      if (!disposed) onSaved(saved)
    } else if (!updatedAt) status.value = ''
  }

  async function save({ manual = false } = {}) {
    if (!dirty.value) return true
    if (discarded || busy.value || photosBusy.value || conflict.value) return false
    if (supabase && user.value?.id !== owner) return false
    if (!updatedAt && !diaryHasContent(draft)) {
      finishRevision(null, revision)
      return true
    }
    clearTimeout(timer)
    const version = revision
    const photos = uploader.value
    let submitted
    let staged = false
    busy.value = true
    error.value = ''
    try {
      submitted = { ...diaryDraft(draft), images: photos.beginSave({ readyOnly: !manual }) }
      staged = true
      let saved
      try {
        saved = await saveDiaryDay({ id, day, updatedAt, draft: submitted })
      } catch (cause) {
        if (!(cause instanceof DiaryConflictError)) throw cause
        const latest = await fetchDiaryDay(day)
        if (!latest || latest.id !== id || !fieldsMatch(submitted, latest)) {
          conflict.value = true
          throw cause
        }
        saved = latest
      }
      photos.finishSave(true)
      finishRevision(saved, version)
      return true
    } catch (cause) {
      if (staged) photos.finishSave(false)
      checkpoint()
      error.value = cause.message || '暂时无法同步，草稿已留在本机。'
      return false
    } finally { busy.value = false }
  }

  function protectDraft() {
    checkpoint()
    void save()
  }

  function onVisibility() {
    if (document.hidden) protectDraft()
  }

  function stop() {
    discarded = true
    dirty.value = false
    clearTimeout(timer)
  }

  watch(draft, () => {
    revision++
    lastChange = Date.now()
    dirty.value = true
    status.value = '草稿待同步'
    checkpoint()
    schedule()
  }, { deep: true, flush: 'sync' })
  watch(photosBusy, value => { if (!value) schedule() })
  onMounted(() => {
    if (recovered) checkpoint()
    schedule()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', protectDraft)
    window.addEventListener('online', protectDraft)
  })
  onBeforeUnmount(() => {
    disposed = true
    clearTimeout(timer)
    protectDraft()
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', protectDraft)
    window.removeEventListener('online', protectDraft)
  })
  return { id, draft, initialImages, dirty, busy, conflict, error, storageError, status, save, stop }
}
