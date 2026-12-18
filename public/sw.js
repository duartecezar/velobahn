// Velobahn's service worker (v0.6): the app opens offline, and the bike ticket's notifications.
//
// - Pages: the network first, so a new version is used from the next load; the last copy only when
//   offline. The app is one page, so any address in it falls back to it.
// - The build's files (/_next/static/, their names change with their content): from the cache once
//   fetched.
// - The app's other files (map worker, emoji, train lines): the network first, the last copy offline.
// - Never: our API (/api/), other sites (map tiles, routing, weather), anything but GET, ranges.
//
// No skipWaiting: a new worker waits until every window of the app has closed, so nothing changes
// under a running trip, and nothing here ever reloads a page. Tests: tests/service-worker.test.ts.

// Bump when this file's caching changes: older caches are deleted on activate.
const VERSION = "v1";
const SHELL = `velobahn-shell-${VERSION}`;
const STATIC = `velobahn-static-${VERSION}`;
/** The build files kept at most, oldest out first: older builds' files pile up otherwise. */
const STATIC_MAX = 200;

/** How a request is answered: "page", "static", "file", or null when the worker stays out of it. */
function routeOf(request) {
  if (request.method !== "GET" || request.headers.has("range")) return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return null;
  if (request.mode === "navigate") return "page";
  if (url.pathname.startsWith("/_next/static/")) return "static";
  if (url.pathname.startsWith("/_next/")) return null;
  return "file";
}

/** The page's address without its query: one copy per page. */
const pageKey = (url) => new URL(new URL(url).pathname, self.location.origin).href;

async function trim(cache) {
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - STATIC_MAX))) await cache.delete(old);
}

async function page(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(pageKey(request.url), response.clone());
    return response;
  } catch (offline) {
    const copy = (await cache.match(pageKey(request.url))) ?? (await cache.match(pageKey(self.location.origin)));
    if (copy) return copy;
    throw offline;
  }
}

async function built(request) {
  const cache = await caches.open(STATIC);
  const copy = await cache.match(request);
  if (copy) return copy;
  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
    await trim(cache);
  }
  return response;
}

async function file(request) {
  const cache = await caches.open(SHELL);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (offline) {
    const copy = await cache.match(request);
    if (copy) return copy;
    throw offline;
  }
}

/** The planner's page and the build files it names, so the app opens offline after one visit. */
async function keepShell() {
  const response = await fetch(new Request(new URL("/", self.location.origin).href, { cache: "reload" }));
  if (!response.ok) return;
  const html = await response.clone().text();
  await (await caches.open(SHELL)).put(pageKey(self.location.origin), response);
  const files = new Set(html.match(/\/_next\/static\/[^"'\s()\\<>]+/g) ?? []);
  const cache = await caches.open(STATIC);
  await Promise.all(
    [...files].map(async (path) => {
      try {
        const got = await fetch(new URL(path, self.location.origin).href);
        if (got.ok) await cache.put(new URL(path, self.location.origin).href, got);
      } catch {
        // Kept when the page fetches it.
      }
    }),
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(keepShell().catch(() => {}));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith("velobahn-") && name !== SHELL && name !== STATIC) await caches.delete(name);
      }
      // The first worker starts serving the open page's next requests; nothing is reloaded.
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const route = routeOf(event.request);
  if (route === "page") event.respondWith(page(event.request));
  else if (route === "static") event.respondWith(built(event.request));
  else if (route === "file") event.respondWith(file(event.request));
});

// The bike ticket's reminder (app/api/cron/ticket-push): {title, body, url}.
self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = {};
  }
  const title = typeof message.title === "string" ? message.title : "Velobahn";
  const url = typeof message.url === "string" && message.url.startsWith("/") ? message.url : "/";
  event.waitUntil(self.registration.showNotification(title, { body: typeof message.body === "string" ? message.body : "", tag: "ticket", data: { url } }));
});

// Tapped: the app, at the place the message names. An open window is focused and told where to go
// (components/Planner.tsx), never reloaded: a trip may be running in it.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/";
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const here = open.find((client) => new URL(client.url).origin === self.location.origin);
      if (here) {
        await here.focus();
        here.postMessage({ type: "velobahn:open", url });
      } else await self.clients.openWindow(url);
    })(),
  );
});
