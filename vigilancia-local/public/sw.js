/**
 * Service Worker minimo.
 * Cachea el "shell" de la app para que la PWA sea instalable y
 * cargue rapido. El video NUNCA se cachea: siempre es en vivo.
 */
const CACHE = 'vigilancia-local-v3';
const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/motion.js',
  '/storage.js',
  '/alerts.js',
  '/icon.svg',
  '/manifest.webmanifest',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // No interferir con el WebSocket ni con peticiones que no sean GET
  if (e.request.method !== 'GET') return;

  // Estrategia: red primero, cache como respaldo (para el shell).
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (SHELL.includes(url.pathname) || url.pathname === '/') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html')))
  );
});
