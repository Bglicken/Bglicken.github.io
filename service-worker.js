const IMAGE_CACHE = "bg-image-cache-v3";

self.addEventListener("install", event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("bg-image-cache-") && key !== IMAGE_CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  const data = event.data || {};
  if (data.type === "REFRESH_CACHED_ICON_IMAGES") {
    event.waitUntil((async () => {
      const cache = await caches.open(IMAGE_CACHE);
      const requests = await cache.keys();
      await Promise.all(requests.filter(request => {
        const url = new URL(request.url);
        return url.hostname === "minecraft.wiki" || url.hostname.endsWith("mcasset.cloud");
      }).map(async request => {
        try {
          const response = await fetch(new Request(request, {cache:"reload"}));
          if (response.ok || response.type === "opaque") {
            await cache.delete(request);
            await cache.put(request, response.clone());
          }
        } catch (_) {
          // Keep the last known-good icon if the refresh request fails.
        }
      }));
    })());
  }
  if (data.type === "PURGE_IMAGE" && typeof data.url === "string") {
    event.waitUntil(caches.open(IMAGE_CACHE).then(cache => cache.delete(data.url)));
  }
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || request.destination !== "image") return;
  const url = new URL(request.url);
  if (url.protocol !== "https:") return;

  event.respondWith((async () => {
    const cache = await caches.open(IMAGE_CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;

    try {
      const response = await fetch(request);
      // Cross-origin images may be opaque when the image host does not enable CORS.
      // Opaque responses are cacheable; if an image fails to render, the page purges it.
      if (response.ok || response.type === "opaque") {
        await cache.put(request, response.clone());
      }
      return response;
    } catch (error) {
      const fallback = await cache.match(request);
      if (fallback) return fallback;
      throw error;
    }
  })());
});
