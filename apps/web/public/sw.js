/*
 * Removes the old web app's service worker (app.getfalcon.co). Installed
 * copies ask for this address when they check for an update; this version
 * drops the worker's caches, unregisters itself and reloads open windows,
 * which the server then sends to getfalcon.co. Keep it while such copies may
 * still be out there.
 */
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key.startsWith("falcon-")).map((key) => caches.delete(key)));
      await self.clients.claim();
      const windows = await self.clients.matchAll({ type: "window" });
      await self.registration.unregister();
      await Promise.all(windows.map((client) => client.navigate(client.url).catch(() => undefined)));
    })(),
  );
});
