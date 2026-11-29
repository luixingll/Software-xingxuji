import { onBeforeUnmount, watch } from 'vue'
import { activeArchiveId } from '../repository/local/index.ts'
import { user } from './supabase.js'

export function useFormDraft(name, fields, { version = '', extra = {} } = {}) {
  const owner = activeArchiveId.value || user.value?.id
  if (!owner || typeof sessionStorage === 'undefined') return () => {}
  const key = 'xingxuji:form:' + JSON.stringify([owner, name])
  let timer
  let dirty = false
  let complete = false
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (saved?.version === version && saved.fields) {
      for (const field of Object.keys(fields)) if (Object.hasOwn(saved.fields,field)) fields[field] = saved.fields[field]
      for (const [name, target] of Object.entries(extra)) if (Object.hasOwn(saved.extra ?? {},name)) target.value = saved.extra[name]
    }
  } catch {}

  function persist() {
    if (!dirty || complete || owner !== (activeArchiveId.value || user.value?.id)) return
    try {
      sessionStorage.setItem(key, JSON.stringify({ fields, version, extra: Object.fromEntries(
        Object.entries(extra).map(([name, source]) => [name,source.value]),
      ) }))
      dirty = false
    } catch {}
  }

  watch([fields,...Object.values(extra)], () => {
    if (complete) return
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(persist, 1000)
  }, { deep: true, flush: 'sync' })
  onBeforeUnmount(() => { clearTimeout(timer); persist() })
  return () => {
    complete = true
    clearTimeout(timer)
    try { sessionStorage.removeItem(key) } catch {}
  }
}
