/*
  Makes Questline work offline. On the first visit it stores every file below
  on the phone; after that the app opens without a connection.
  If you change any file, change VERSION too, or phones keep the old copy.
*/
const VERSION = '3.0.0';
const CACHE = 'questline-' + VERSION;
const FILES = ['./', 'index.html', 'styles.css', 'engine.js', 'icons.js', 'app.js', 'manifest.webmanifest', 'font.woff2', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  // All files or none, so versions are never mixed.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('questline-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => { if (e.data === 'update') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    caches.open(CACHE).then((c) =>
      c.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).catch(() => {
        if (e.request.mode === 'navigate') return c.match('index.html');
        return Response.error();
      }))
    )
  );
});
