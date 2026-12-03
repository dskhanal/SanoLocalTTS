// The production build prepends the release identifier and its file list.
const scope = self.registration.scope;
const prefix = 'sano-studio-shell:' + scope + ':';
const cacheName = prefix + release;
const urls = new Set(files.map(file => new URL(file, scope).href));
const index = new URL('index.html', scope).href;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...urls].map(url => new Request(url, { cache: 'reload' })));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate') url.search = '';
  const key = url.href === scope ? index : url.href;
  // Model loaders already cache their own downloads. Leave those requests,
  // user audio, Office integration and other sites on this origin alone.
  if (key.startsWith(new URL('models/ampixa-heart/', scope).href) && url.pathname.endsWith('.js')) {
    event.respondWith((async () => {
      const cache = await caches.open('sano-local-tts-ampixa');
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone()).catch(() => {});
      return response;
    })());
    return;
  }
  if (!urls.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(key) ?? fetch(request);
  })());
});
