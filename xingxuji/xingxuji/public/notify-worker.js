self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(self.clients.matchAll({ type:'window' }).then(clients => {
    const client = clients.find(window => new URL(window.url).origin===self.location.origin)
    return client ? client.focus() : self.clients.openWindow('/home')
  }))
})
