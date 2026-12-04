// The build prepends the version and file list for this release.
const scope = self.registration.scope;
const cachePrefix = `gallery-memo-app:${scope}:`;
const cacheName = `${cachePrefix}${build.version}`;
const staticUrls = new Set(build.files.map((file) => new URL(file, scope).href));
const entryUrl = new URL('index.html', scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(cacheName);
      await cache.addAll([...staticUrls].map((url) => new Request(url, { cache: 'reload', redirect: 'error' })));
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const versions = await caches.keys();
    await Promise.all(versions.filter((key) => key.startsWith(cachePrefix) && key !== cacheName).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  url.search = '';
  const key = url.href === scope ? entryUrl : url.href;
  if (!staticUrls.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    return await cache.match(key) || fetch(event.request);
  })());
});
