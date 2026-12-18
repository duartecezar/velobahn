// The service worker (public/sw.js, v0.6), run as the browser runs it but with stand-ins for the
// network, the caches and the open windows. Pages: the network first, the last copy only when
// offline. The build's hashed files: from the cache. Never our API, map tiles or other sites. No
// skipWaiting: a new version takes over only once every window has closed, never mid-trip.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const ORIGIN = "https://velobahn.example.com";
const SOURCE = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

class FakeCache {
  entries = new Map<string, Response>();
  key = (r: Request | string) => (typeof r === "string" ? new URL(r, ORIGIN).href : r.url);
  async match(r: Request | string) {
    return this.entries.get(this.key(r))?.clone();
  }
  async put(r: Request | string, res: Response) {
    this.entries.set(this.key(r), res);
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(r: Request | string) {
    return this.entries.delete(this.key(r));
  }
}

function worker({ online = true, pages = {} as Record<string, string> } = {}) {
  const handlers: Record<string, (e: any) => void> = {};
  const stores = new Map<string, FakeCache>();
  const network: string[] = [];
  const state = { online, skipped: false, claimed: false };
  const shown: { title: string; options: any }[] = [];
  const windows: { url: string; focused: boolean; messages: unknown[] }[] = [];
  const opened: string[] = [];
  const caches = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new FakeCache());
      return stores.get(name)!;
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
  };
  const fetch = async (input: Request | string) => {
    const url = typeof input === "string" ? new URL(input, ORIGIN).href : input.url;
    network.push(url);
    if (!state.online) throw new TypeError("Failed to fetch");
    const path = new URL(url).pathname;
    if (path in pages) return new Response(pages[path], { headers: { "Content-Type": "text/html" } });
    if (path.startsWith("/_next/static/") || path.endsWith(".json") || path.endsWith(".mjs")) return new Response(`file ${path}`);
    return new Response("not found", { status: 404 });
  };
  const clients = {
    async claim() {
      state.claimed = true;
    },
    async matchAll() {
      return windows.map((w) => ({ url: w.url, focus: async () => ((w.focused = true), w), postMessage: (m: unknown) => w.messages.push(m) }));
    },
    async openWindow(url: string) {
      opened.push(url);
    },
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (e: any) => void) => (handlers[type] = fn),
    skipWaiting: async () => void (state.skipped = true),
    registration: { showNotification: async (title: string, options: any) => void shown.push({ title, options }) },
    clients,
  };
  vm.runInNewContext(SOURCE, { self, caches, clients, fetch, URL, Request, Response, console, Promise, setTimeout });

  /** A fetch as the browser sends it: whether the worker answered, and with what. */
  async function request(path: string, init: { mode?: string; method?: string; headers?: Record<string, string> } = {}) {
    const req = new Request(new URL(path, ORIGIN).href, { method: init.method ?? "GET", headers: init.headers });
    Object.defineProperty(req, "mode", { value: init.mode ?? "cors" });
    let answer: Promise<Response> | undefined;
    handlers.fetch({ request: req, respondWith: (p: Promise<Response>) => (answer = Promise.resolve(p)) });
    return answer ? { handled: true, response: await answer } : { handled: false, response: undefined };
  }
  async function lifecycle(type: "install" | "activate") {
    let wait: Promise<unknown> = Promise.resolve();
    handlers[type]({ waitUntil: (p: Promise<unknown>) => (wait = p) });
    await wait;
  }
  async function event(type: string, e: Record<string, unknown>) {
    let wait: Promise<unknown> = Promise.resolve();
    handlers[type]({ ...e, waitUntil: (p: Promise<unknown>) => (wait = p) });
    await wait;
  }
  return { request, lifecycle, event, stores, network, state, shown, windows, opened, caches };
}

const SHELL_HTML = `<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/css/app-1a2b.css"></head><body><script src="/_next/static/chunks/main-3c4d.js" async=""></script><script>self.__next_f.push([1,"\\"/_next/static/chunks/page-5e6f.js\\""])</script></body></html>`;

test("installing: the planner's page and its build files are kept for offline; no skipWaiting", async () => {
  const w = worker({ pages: { "/": SHELL_HTML } });
  await w.lifecycle("install");
  assert.equal(w.state.skipped, false);
  const kept = (await Promise.all([...w.stores.values()].map(async (c) => (await c.keys()).map((r) => new URL(r.url).pathname)))).flat().sort();
  assert.deepEqual(kept, ["/", "/_next/static/chunks/main-3c4d.js", "/_next/static/chunks/page-5e6f.js", "/_next/static/css/app-1a2b.css"]);
});

test("pages: the network first, kept for later; offline, the last copy, for any address in the app", async () => {
  const w = worker({ pages: { "/": "<html>v2</html>" } });
  const online = await w.request("/?settings=ticket", { mode: "navigate" });
  assert.equal(online.handled, true);
  assert.equal(await online.response!.text(), "<html>v2</html>");
  w.state.online = false;
  const offline = await w.request("/", { mode: "navigate" });
  assert.equal(await offline.response!.text(), "<html>v2</html>");
  const other = await w.request("/somewhere", { mode: "navigate" });
  assert.equal(await other.response!.text(), "<html>v2</html>", "the app's one page, whatever the address");
  // A page the server refused isn't kept over the good copy.
  w.state.online = true;
  const pagesBefore = w.network.length;
  const refused = await w.request("/missing", { mode: "navigate" });
  assert.equal(refused.response!.status, 404);
  assert.equal(w.network.length, pagesBefore + 1);
  w.state.online = false;
  assert.equal(await (await w.request("/", { mode: "navigate" })).response!.text(), "<html>v2</html>");
});

test("the build's hashed files: from the cache once fetched, without asking the network again", async () => {
  const w = worker();
  const first = await w.request("/_next/static/chunks/main-3c4d.js");
  assert.equal(await first.response!.text(), "file /_next/static/chunks/main-3c4d.js");
  const asked = w.network.length;
  w.state.online = false;
  const again = await w.request("/_next/static/chunks/main-3c4d.js");
  assert.equal(await again.response!.text(), "file /_next/static/chunks/main-3c4d.js");
  assert.equal(w.network.length, asked);
});

test("never touched: our API, other sites (map tiles, routing, weather), anything but GET, ranges, the worker itself", async () => {
  const w = worker();
  for (const [path, init] of [
    ["/api/sync", {}],
    ["/api/route?from=1", {}],
    ["https://tiles.example.org/planet/12/2200/1343.pbf", {}],
    ["https://api.example.net/route", { mode: "navigate" }],
    ["/api/push", { method: "PUT" }],
    ["/", { method: "POST", mode: "navigate" }],
    ["/_next/static/media/clip.mp4", { headers: { Range: "bytes=0-100" } }],
    ["/sw.js", {}],
    ["/_next/image?url=x", {}],
  ] as const) {
    assert.equal((await w.request(path, init)).handled, false, path);
  }
  assert.equal(w.stores.size, 0, "nothing kept");
});

test("the app's other files (map worker, emoji, train lines): the network first, the last copy offline", async () => {
  const w = worker();
  await w.request("/transit-berlin.json");
  w.state.online = false;
  assert.equal(await (await w.request("/transit-berlin.json")).response!.text(), "file /transit-berlin.json");
});

test("blocked caches and full storage do not break successful online responses", async (t) => {
  for (const blocked of [true, false]) {
    const w = worker({ pages: { "/": "<html>current</html>" } });
    if (blocked) t.mock.method(w.caches, "open", async () => { throw new Error("storage blocked"); });
    else t.mock.method(FakeCache.prototype, "put", async () => { throw new Error("quota exceeded"); });
    for (const [path, init] of [["/", { mode: "navigate" }], ["/_next/static/chunks/current.js", {}], ["/transit-berlin.json", {}]] as const) {
      const response = (await w.request(path, init)).response!;
      assert.equal(response.status, 200);
      assert.equal(await response.text(), path === "/" ? "<html>current</html>" : `file ${path}`);
    }
    t.mock.restoreAll();
  }
});

test("activating: this version's caches stay, older ones of ours go, others' are left alone; open pages are claimed, not reloaded", async () => {
  const w = worker({ pages: { "/": SHELL_HTML } });
  await w.caches.open("velobahn-shell-v0");
  await w.caches.open("velobahn-static-v0");
  await w.caches.open("someone-else");
  await w.lifecycle("install");
  await w.lifecycle("activate");
  const names = await w.caches.keys();
  assert.ok(!names.includes("velobahn-shell-v0") && !names.includes("velobahn-static-v0"));
  assert.ok(names.includes("someone-else"));
  assert.ok(names.some((n) => n.startsWith("velobahn-shell-")));
  assert.equal(w.state.claimed, true);
});

test("a push: shown as sent; tapped, the open app is focused and told where to go, never reloaded; with none open, it opens there", async () => {
  const w = worker();
  const payload = { title: "Velobahn", body: "Your bike ticket ends today. Bought a new one? Open Velobahn to renew.", url: "/?settings=ticket" };
  await w.event("push", { data: { json: () => payload } });
  assert.equal(w.shown.length, 1);
  assert.equal(w.shown[0].title, "Velobahn");
  assert.equal(w.shown[0].options.body, payload.body);
  assert.equal(w.shown[0].options.data.url, "/?settings=ticket");

  let closed = false;
  const click = { notification: { data: { url: "/?settings=ticket" }, close: () => (closed = true) } };
  await w.event("notificationclick", click);
  assert.equal(closed, true);
  assert.deepEqual(w.opened, ["/?settings=ticket"]);

  w.windows.push({ url: `${ORIGIN}/`, focused: false, messages: [] });
  await w.event("notificationclick", click);
  assert.equal(w.windows[0].focused, true);
  // From the worker's own realm: compared as JSON.
  assert.equal(JSON.stringify(w.windows[0].messages), JSON.stringify([{ type: "velobahn:open", url: "/?settings=ticket" }]));
  assert.equal(w.opened.length, 1, "no second window");
});
