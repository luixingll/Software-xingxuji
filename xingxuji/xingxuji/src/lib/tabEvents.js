const key = 'xingxuji:tab-event'
const received = new Set()
const subscribers = new Set()
let channel

function receive(event) {
  if (!event || typeof event.id !== 'string' || received.has(event.id)) return
  if (!['sign-out', 'expired', 'profile', 'archive'].includes(event.type)) return
  received.add(event.id)
  if (received.size > 64) received.delete(received.values().next().value)
  for (const subscriber of subscribers) subscriber(event)
}
const onMessage = event => receive(event.data)
const onStorage = event => {
  if (event.key !== key || !event.newValue) return
  try { receive(JSON.parse(event.newValue)) } catch {}
}

export function publishTabEvent(type, owner) {
  const event = { type, owner, id: crypto.randomUUID() }
  received.add(event.id)
  if (received.size > 64) received.delete(received.values().next().value)
  channel?.postMessage(event)
  try { localStorage.setItem(key, JSON.stringify(event)) } catch {}
}

export function startTabEvents(subscriber) {
  if (!subscribers.size) {
    window.addEventListener('storage', onStorage)
    if (typeof window.BroadcastChannel === 'function') {
      channel = new window.BroadcastChannel('xingxuji')
      channel.addEventListener('message', onMessage)
    }
  }
  subscribers.add(subscriber)
  return () => {
    subscribers.delete(subscriber)
    if (!subscribers.size) {
      window.removeEventListener('storage', onStorage)
      channel?.removeEventListener('message', onMessage)
      channel?.close()
      channel = undefined
    }
  }
}
