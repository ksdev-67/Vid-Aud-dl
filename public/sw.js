// VidAud service worker: keeps the app shell available offline.
// It only handles this site's own files. Calls to the download server are on
// another origin and are never intercepted or cached.
const CACHE = "vidaud-shell-v10";
const SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/base.css",
  "css/layout.css",
  "css/components.css",
  "css/pages.css",
  "js/app.js", "js/api.js", "js/batch.js", "js/choose.js", "js/config.js", "js/downloader.js", "js/firebase.js",
  "js/desktop.js", "js/fx.js", "js/getapp.js", "js/history.js", "js/icons.js", "js/notify.js", "js/pwa.js", "js/queue.js", "js/schedule.js",
  "js/settings.js", "js/state.js", "js/ui.js", "js/urlfile.js", "js/utils.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map((url) => cache.add(url).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Network first, so a new deploy shows up straight away; the cache is the offline fallback.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((hit) => hit || (req.mode === "navigate" ? caches.match("index.html") : Response.error()))
      )
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const open = wins.find((w) => "focus" in w);
      if (open) return open.focus();
      return self.clients.openWindow("./#/queue");
    })
  );
});
