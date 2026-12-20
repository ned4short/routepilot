const CACHE_NAME = 'routepilot-shell-v6';
const SHELL = ['./manifest.webmanifest', './favicon.svg?v=rp', './icons/routepilot-32.png?v=rp', './icons/routepilot-192.png?v=rp', './icons/routepilot-512.png?v=rp'];
async function cacheShell(response, includeStaticAssets = false) {
  const cache = await caches.open(CACHE_NAME);
  const root = self.registration.scope;
  const html = await response.clone().text();
  const assets = [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
    .map((match) => new URL(match[1], root))
    .filter((url) => url.origin === self.location.origin && /\.(?:js|css|svg)$/.test(url.pathname))
    .map((url) => url.href);
  // Commit the HTML last: a failed asset download must leave the previous,
  // complete offline shell intact, not point it at unavailable hashed bundles.
  const urls = [...(includeStaticAssets ? SHELL : []), ...assets]
    .map((asset) => new URL(asset, root).href);
  // Cache.addAll rejects duplicate keys, including relative/absolute aliases.
  await cache.addAll([...new Set(urls)]);
  await cache.put(root, response);
}
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const root = self.registration.scope;
    const response = await fetch(root, { cache: 'reload' });
    if (!response.ok) throw new Error('RoutePilot app shell could not be loaded.');
    await cacheShell(response, true);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('routepilot-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  const pathname = new URL(request.url).pathname;
  if (pathname === '/api' || pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    const network = fetch(request);
    // Keep the worker alive until the complete replacement shell is stored.
    // Cache failure must not prevent an otherwise successful online navigation.
    event.waitUntil(network.catch(() => undefined).then((response) =>
      response?.ok ? cacheShell(response.clone()) : undefined
    ).catch((cause) => console.warn('RoutePilot offline shell refresh failed', cause)));
    event.respondWith(network.catch(() => caches.open(CACHE_NAME)
      .then((cache) => cache.match(self.registration.scope))
      .then((response) => response || Response.error())));
    return;
  }
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
    if (response.ok && /\.(?:js|css|svg|woff2?)$/i.test(new URL(request.url).pathname)) {
      const copy = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
    }
    return response;
  })));
});
