// Retire the old Flutter worker without deleting other GitHub Pages apps' caches.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(self.registration.unregister());
});
