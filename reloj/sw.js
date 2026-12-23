/* Service Worker del Reloj — permite que la app funcione offline. */
var CACHE = "reloj-v1";
var ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png"
];

self.addEventListener("install", function (e) {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE).then(function (cache) {
      // Cacheamos uno por uno para que un ícono faltante no rompa la instalación.
      return Promise.all(
        ASSETS.map(function (url) {
          return cache.add(url).catch(function () {});
        })
      );
    })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (k) {
          if (k !== CACHE) return caches.delete(k);
        })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (e) {
  if (e.request.method !== "GET") return;
  e.respondWith(
    caches.match(e.request).then(function (cached) {
      return (
        cached ||
        fetch(e.request).then(function (resp) {
          var copy = resp.clone();
          caches.open(CACHE).then(function (cache) {
            cache.put(e.request, copy).catch(function () {});
          });
          return resp;
        }).catch(function () {
          // Si falla la red y no hay caché, devolvemos el index como respaldo.
          return caches.match("./index.html");
        })
      );
    })
  );
});
