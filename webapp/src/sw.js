const CACHE = 'cicada-app-__VERSION__'
const FILES = __FILES__

self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(CACHE)
  const queue = ['./', ...FILES.filter(f => f !== 'index.html')]
  await Promise.all(Array.from({ length: 6 }, async () => { for (let f = queue.shift(); f; f = queue.shift()) await c.add(new Request(f, { cache: 'no-cache' })) }))
  if (!self.registration.active) await self.skipWaiting()
})()))

self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('cicada-app-') && k !== CACHE) await caches.delete(k)
  await self.clients.claim()
})()))

self.addEventListener('message', e => { if (e.data === 'update') self.skipWaiting() })

const isolated = r => {
  if (r.status === 0 || r.type === 'opaque') return r
  const headers = new Headers(r.headers)
  headers.set('Cross-Origin-Opener-Policy', 'same-origin')
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless')
  headers.set('Cross-Origin-Resource-Policy', 'same-origin')
  return new Response(r.status === 204 || r.status === 304 ? null : r.body, { status: r.status, statusText: r.statusText, headers })
}

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url)
  const scope = new URL(self.registration.scope)
  if (e.request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname) || url.pathname.startsWith(`${scope.pathname}models/`)) return
  e.respondWith((async () => {
    const c = await caches.open(CACHE)
    const hit = await c.match(e.request.mode === 'navigate' ? scope.href : url.origin + url.pathname)
    return isolated(hit ?? await fetch(e.request))
  })())
})
