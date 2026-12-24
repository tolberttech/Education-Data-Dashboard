// Keeps the app itself (not the data) on the device, so it opens on a weak or missing connection.
// Data is saved separately by the app and is removed when the person signs out.
const CACHE = 'app-v1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return
  if (url.pathname.startsWith('/assets/')) {
    // File names change with every release, so a saved copy is always right.
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request)
      if (hit) return hit
      const res = await fetch(e.request)
      if (res.ok) c.put(e.request, res.clone())
      return res
    }))
  } else if (e.request.mode === 'navigate') {
    // Use the network, but give up after 4 seconds and open the saved copy.
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const net = fetch('/').then(async (res) => {
        if (res.ok) {
          await c.put('/', res.clone())
          const html = await res.clone().text()
          const live = new Set([...html.matchAll(/\/assets\/[^"']+/g)].map((m) => m[0]))
          const entry = [...live].filter((p) => p.endsWith('.js') || p.endsWith('.css'))
          await Promise.all(entry.map(async (p) => { if (!(await c.match(p))) await c.add(p).catch(() => {}) }))
        }
        return res
      })
      const saved = await c.match('/')
      if (!saved) return net
      return Promise.race([net.catch(() => saved), new Promise((r) => setTimeout(() => r(saved.clone()), 4000))])
    }))
  }
})
