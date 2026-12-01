const VERSION = "codebreaker-pwa-v5";
const SHELL_CACHE = `${VERSION}-shell`;
const RUNTIME_CACHE = `${VERSION}-runtime`;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.all([
        "/",
        "/multiplayer",
        "/app-icon.png",
        "/app-icon-192.png",
        "/app-icon-512.png",
        "/icon.png",
      ].map((asset) => cache.add(asset).catch(() => undefined))),
    )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("push", (event) => {
  let payload = { title: "Codebreaker", body: "New transmission received.", data: {} };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    // Keep a useful notification even when a provider sends malformed data.
  }
  if (payload.data.expires_at && Date.parse(payload.data.expires_at) <= Date.now()) return;
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: "/app-icon-192.png",
      badge: "/app-icon-192.png",
      data: payload.data,
      tag: payload.data.challenge_id || "codebreaker-social",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
    const data = event.notification.data || {};
    if (data.challenge_id && Date.parse(data.expires_at) > Date.now()) {
      return clients.openWindow(`/multiplayer/${encodeURIComponent(data.room_id)}?challenge=${encodeURIComponent(data.challenge_id)}`);
    }
    const existing = clientList.find((client) => "focus" in client);
    if (existing) return existing.focus();
    return clients.openWindow("/");
  }));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || (url.pathname.startsWith("/socket.io") || url.pathname === "/session-socket")) return;

  if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/social/") || url.pathname.startsWith("/game/") || url.pathname === "/leaderboard" || url.pathname === "/wakeup") return;

  // Next.js route payloads belong to the deployment that generated them.
  if (request.headers.has("RSC") || url.searchParams.has("_rsc")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (!response.ok) throw new Error(`Navigation failed: ${response.status}`);
          const copy = response.clone();
          caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || (url.pathname.startsWith("/multiplayer/") ? offlineResponse() : caches.match("/").then(shell => shell || offlineResponse())))),
    );
    return;
  }

  event.respondWith(
    caches.match(request)
      .then((cached) => cached || fetch(request).then((response) => {
        if (response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      }))
      .catch(() => offlineResponse()),
  );
});

function offlineResponse() {
  return new Response("Offline", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
