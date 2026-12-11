"use strict";
// Deliberately do not cache admin pages, API responses, identity tokens or platform data.
self.addEventListener("install", event => self.skipWaiting());
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", event => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/admin")) {
    event.respondWith(fetch(event.request, { cache: "no-store" }));
  }
});
