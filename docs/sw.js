// Service worker: shows push notifications and keeps the app working offline.
const CACHE = "chapter-alerts-v1";
const SHELL = ["./", "index.html", "app.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/apple-touch-icon.png", "icons/badge-96.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first, so the app is always current; fall back to the cache when offline.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && !req.url.includes("feed.json")) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("./"))),
  );
});

// ----- unread count for the Home Screen badge -----
const BADGE_KEY = "/__badge-count";
async function getCount() {
  const r = await (await caches.open(CACHE)).match(BADGE_KEY);
  return r ? Number(await r.text()) || 0 : 0;
}
async function setCount(n) {
  await (await caches.open(CACHE)).put(BADGE_KEY, new Response(String(n)));
  if (self.navigator.setAppBadge) {
    try { n > 0 ? await self.navigator.setAppBadge(n) : await self.navigator.clearAppBadge(); } catch {}
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  const title = data.title || "New chapter";
  event.waitUntil((async () => {
    await self.registration.showNotification(title, {
      body: data.body || "A new chapter is out on MangaDex.",
      tag: data.tag,
      icon: "icons/icon-192.png",
      badge: "icons/badge-96.png",
      data: { url: data.url || "./" },
    });
    await setCount((await getCount()) + 1);
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "./";
  event.waitUntil((async () => {
    await setCount(Math.max(0, (await getCount()) - 1));
    return self.clients.openWindow(url);
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "clear-badge") event.waitUntil(setCount(0));
});
