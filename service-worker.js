const APP_VERSION = "10";
const CACHE_NAME = `roster-shell-v${APP_VERSION}`;
const APP_SHELL = [
  `./index.html?v=${APP_VERSION}`,
  `./styles.css?v=${APP_VERSION}`,
  `./app.js?v=${APP_VERSION}`,
  "./manifest.json",
  "./icon.svg",
  "./icon-180.png",
  `./vendor/lz-string.min.js?v=${APP_VERSION}`,
  `./vendor/qrcode.js?v=${APP_VERSION}`,
  `./vendor/jsQR.js?v=${APP_VERSION}`,
  "./vendor/jsQR.LICENSE"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("roster-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(caches.match(`./index.html?v=${APP_VERSION}`).then((cached) => cached || fetch(request)));
    return;
  }
  event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
});
