export async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Local files or denied clipboard permissions can still support a user-initiated copy.
  }

  const previousFocus = document.activeElement
  const selection = document.getSelection()
  const previousRanges = Array.from({ length: selection?.rangeCount ?? 0 }, (_, index) => selection.getRangeAt(index))
  const field = document.createElement('textarea')
  field.value = text
  field.readOnly = true
  field.tabIndex = -1
  Object.assign(field.style, { position: 'fixed', inset: '0 auto auto 0', opacity: '0', pointerEvents: 'none' })
  document.body.append(field)
  try {
    field.focus({ preventScroll: true })
    field.select()
    field.setSelectionRange(0, field.value.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    field.remove()
    previousFocus?.focus?.({ preventScroll: true })
    selection?.removeAllRanges()
    for (const range of previousRanges) selection.addRange(range)
  }
}
