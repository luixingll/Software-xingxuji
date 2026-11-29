const preferenceKey = 'sx_focus_preferences'
const interruptionKey = 'sx_focus_interrupted'
const legacyKeys = ['sx_timer_state', 'sx_study_timer', 'xingxuji:timer-state', 'pinia:studyTimer']
const legacyStores = ['pinia', 'persist', 'sx_persist', 'xingxuji:persist']
const legacySlices = ['timer', 'studyTimer', ...legacyKeys]
const defaults = { focusMinutes: 25, countdownMinutes: 25, restMinutes: 5, autoRest: false }

function validPreferences(input) {
  const result = {}
  for (const key of ['focusMinutes', 'countdownMinutes', 'restMinutes']) {
    const value = Number(input?.[key])
    if (Number.isInteger(value) && value >= 1 && value <= 180) result[key] = value
  }
  if (typeof input?.autoRest === 'boolean') result.autoRest = input.autoRest
  return result
}

export function readStudyPreferences() {
  try { return { ...defaults, ...validPreferences(JSON.parse(window.localStorage.getItem(preferenceKey))) } }
  catch { return { ...defaults } }
}

export function writeStudyPreferences(patch) {
  try {
    window.localStorage.setItem(preferenceKey, JSON.stringify({ ...readStudyPreferences(), ...validPreferences(patch) }))
  } catch {}
}

function restoreLegacyPreferences(raw) {
  let data
  try { data = typeof raw === 'string' ? JSON.parse(raw) : raw } catch { return }
  if (!data || typeof data !== 'object') return
  const candidate = data.timer ?? data.studyTimer ?? data
  if (!window.localStorage.getItem(preferenceKey)) {
    writeStudyPreferences(candidate)
  }
}

export function clearLegacyTimerStorage() {
  try { if(window.localStorage.getItem(preferenceKey)) writeStudyPreferences({}) } catch {}
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      const storage = window[name]
      storage.removeItem(interruptionKey)
      for (const key of legacyKeys) {
        const raw = storage.getItem(key)
        if (raw) restoreLegacyPreferences(raw)
        storage.removeItem(key)
      }
      for (const key of legacyStores) {
        let data
        try { data = JSON.parse(storage.getItem(key)) } catch { continue }
        if (!data || Array.isArray(data) || typeof data !== 'object') continue
        let changed = false
        for (const slice of legacySlices) {
          if (!Object.hasOwn(data, slice)) continue
          restoreLegacyPreferences(data[slice])
          delete data[slice]
          changed = true
        }
        if (changed) storage.setItem(key, JSON.stringify(data))
      }
    } catch {}
  }
}
