// Retire only the old public shell. Do not clear documents or other projects.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil((async () => {
  const prefix = "contracts-shell:" + self.registration.scope;
  for (const k of await caches.keys()) if (k.startsWith(prefix)) await caches.delete(k);
  await self.clients.claim();
  await self.registration.unregister();
})()));
