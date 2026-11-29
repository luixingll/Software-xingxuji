import { ref } from 'vue'

export const primaryPages = new Set(['home','study','habits','records','smart-entry','wishlist','diary','report','profile','archive-settings'])

function closeOverlay(doc) {
  const focused = doc.activeElement
  const dialogs = doc.querySelectorAll('dialog[open]')
  const dialog = focused?.closest('dialog[open]') ?? Array.from(dialogs).at(-1)
  const menu = (dialog ?? doc).querySelector('details[data-back-menu][open]')
  if (menu) {
    menu.open = false
    menu.querySelector('summary')?.focus()
    return true
  }
  if (!dialog) return false
  if (typeof dialog.requestClose === 'function') dialog.requestClose()
  else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
  return true
}

export function createAppBack(router, notify, { now = Date.now, doc = document } = {}) {
  const canGoBack = ref(false)
  const position = () => router.options.history.state.position
  let root = position()
  let firstExit = null
  let backing = false
  let guardTimer

  function resetPending() {
    clearTimeout(guardTimer)
    backing = false
  }

  const stop = router.afterEach((to, from, failure) => {
    resetPending()
    if (failure) return
    const current = position()
    if (root == null || to.name === 'home' || to.name !== from.name && primaryPages.has(to.name)) root = current
    canGoBack.value = current > root
    firstExit = null
    notify('')
  })

  function back(exit) {
    if (closeOverlay(doc)) { firstExit = null; notify(''); return }
    if (backing) return
    const page = router.currentRoute.value
    if (page.name !== 'home' && canGoBack.value) {
      backing = true
      guardTimer = setTimeout(resetPending, 600)
      router.back()
    } else if (page.name !== 'home') {
      void router.replace(page.meta?.backTo ?? { name: 'home' })
    } else if (exit && firstExit != null && now() - firstExit < 2000) {
      firstExit = null
      notify('')
      void exit()
    } else if (exit) {
      firstExit = now()
      notify('再按一次退出应用')
    }
  }

  return { back, canGoBack, stop: () => { resetPending(); stop() } }
}
