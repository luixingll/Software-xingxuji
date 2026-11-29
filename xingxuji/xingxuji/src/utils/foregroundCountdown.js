export function createForegroundCountdown({ now = () => performance.now(), schedule = setTimeout, cancel = clearTimeout } = {}) {
  let remaining = 0
  let started
  let timer
  let complete

  function pause() {
    if (timer === undefined) return
    remaining = Math.max(0, remaining - (now() - started))
    cancel(timer)
    timer = undefined
  }

  function resume() {
    if (!complete || timer !== undefined) return
    started = now()
    timer = schedule(() => {
      timer = undefined
      const callback = complete
      complete = undefined
      callback()
    }, remaining)
  }

  function set(duration, callback) {
    pause()
    remaining = duration
    complete = callback
  }

  return { set, resume, pause, stop() { pause(); complete = undefined } }
}
