// Our server's /api/sync and /api/sync/account (v0.6): behind the sign-in's token, each account
// reads and writes only its own locked copy, put with the version it was based on (409 if another
// phone put first), at most 5 MB, 300 puts and 1000 fetches a day; deleting the account removes the
// copy and the sign-in. The store and sign-in here are stand-ins. Made-up ids.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { syncRoutes, SYNC_LIMITS } = await import("../lib/server/sync");

const A = "8a7d1c2e-0000-4000-8000-00000000000a";
const B = "8a7d1c2e-0000-4000-8000-00000000000b";
const IV = Buffer.alloc(12, 7).toString("base64");
const bytes = (n: number) => Buffer.alloc(n, 1).toString("base64");

function setup(nowMs = Date.parse("2026-12-18T09:00:00Z")) {
  const users = new Map([["token-a", A], ["token-b", B]]);
  const rows = new Map<string, { version: number; iv: string; ciphertext: string; size: number; updatedAt: string }>();
  const deleted: string[] = [];
  let now = nowMs;
  // The database's own count per account, kind and day (UTC), as sync_get and sync_put keep it.
  const used = new Map<string, number>();
  const counted = (kind: string, id: string, limit: number) => {
    const key = `${kind}:${id}:${new Date(now).toISOString().slice(0, 10)}`;
    used.set(key, (used.get(key) ?? 0) + 1);
    return used.get(key)! <= limit;
  };
  const instance = () => syncRoutes({
    auth: {
      user: async (token) => (users.has(token) ? { id: users.get(token)! } : null),
      deleteUser: async (id) => {
        deleted.push(id);
        for (const [t, u] of users) if (u === id) users.delete(t);
        rows.delete(id);
      },
    },
    store: {
      get: async (id, limit) => (counted("get", id, limit) ? (rows.get(id) ?? null) : "limited"),
      put: async (id, blob, ifVersion, limit) => {
        if (!counted("put", id, limit)) return "limited";
        const row = rows.get(id);
        if ((row?.version ?? 0) !== ifVersion) return null;
        rows.set(id, { ...blob, version: ifVersion + 1, updatedAt: new Date(now).toISOString() });
        return ifVersion + 1;
      },
      remove: async (id) => void rows.delete(id),
    },
    now: () => now,
  });
  const routes = instance();
  const call = (method: string, token: string | null, body?: unknown, path = "/api/sync") =>
    new Request(`http://localhost${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
    });
  const put = (token: string, ifVersion: number, ciphertext = bytes(100)) => routes.PUT(call("PUT", token, { ifVersion, iv: IV, ciphertext }));
  const get = (token: string | null) => routes.GET(call("GET", token));
  return { routes, rows, deleted, call, put, get, instance, advance: (ms: number) => (now += ms) };
}

test("no token, or one the sign-in doesn't know: 401, and nothing is read or written", async () => {
  const s = setup();
  assert.equal((await s.get(null)).status, 401);
  assert.equal((await s.get("forged")).status, 401);
  assert.equal((await s.routes.PUT(s.call("PUT", null, { ifVersion: 0, iv: IV, ciphertext: bytes(10) }))).status, 401);
  assert.equal((await s.routes.DELETE(s.call("DELETE", null, undefined, "/api/sync/account"))).status, 401);
  assert.equal(s.rows.size, 0);
});

test("each account reads only its own copy: the server keeps the version, IV, bytes, size and time, nothing else", async () => {
  const s = setup();
  assert.deepEqual(await (await s.get("token-a")).json(), { blob: null });
  const first = await s.put("token-a", 0);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { version: 1 });
  assert.deepEqual(Object.keys(s.rows.get(A)!).sort(), ["ciphertext", "iv", "size", "updatedAt", "version"]);
  assert.equal(s.rows.get(A)!.size, 100);
  const mine = await (await s.get("token-a")).json();
  assert.deepEqual(mine, { blob: { version: 1, iv: IV, ciphertext: bytes(100), updatedAt: "2026-12-18T09:00:00.000Z" } });
  assert.deepEqual(await (await s.get("token-b")).json(), { blob: null }, "B can't see A's copy");
});

test("put with an old version: 409, and the copy stays as it was", async () => {
  const s = setup();
  await s.put("token-a", 0);
  await s.put("token-a", 1, bytes(50));
  const stale = await s.put("token-a", 1, bytes(70));
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error.code, "conflict");
  assert.equal(s.rows.get(A)!.size, 50);
  // A first put when there is already a copy: 409 too.
  assert.equal((await s.put("token-a", 0)).status, 409);
});

test("what a put must hold: a 12-byte IV, base64 bytes, a whole version; at most 5 MB", async () => {
  const s = setup();
  const send = (body: unknown) => s.routes.PUT(s.call("PUT", "token-a", body));
  assert.equal((await send({ ifVersion: 0, iv: "abc", ciphertext: bytes(10) })).status, 400);
  assert.equal((await send({ ifVersion: 0, iv: IV, ciphertext: "not base64!" })).status, 400);
  assert.equal((await send({ ifVersion: 0, iv: IV, ciphertext: "" })).status, 400);
  assert.equal((await send({ ifVersion: -1, iv: IV, ciphertext: bytes(10) })).status, 400);
  assert.equal((await send({ ifVersion: 1.5, iv: IV, ciphertext: bytes(10) })).status, 400);
  assert.equal((await send("{")).status, 400);
  assert.equal((await send({ ifVersion: 0, iv: IV, ciphertext: bytes(5_000_001) })).status, 413);
  assert.equal(s.rows.size, 0);
  assert.equal((await send({ ifVersion: 0, iv: IV, ciphertext: bytes(5_000_000) })).status, 200);
});

test("the day's limits per account: 1000 fetches and 300 puts, then 429 until the next day (UTC); others unaffected", async () => {
  const s = setup();
  assert.deepEqual(SYNC_LIMITS, { get: 1000, put: 300 });
  for (let i = 0; i < 1000; i++) assert.equal((await s.get("token-a")).status, 200);
  const over = await s.get("token-a");
  assert.equal(over.status, 429);
  assert.equal((await over.json()).error.code, "rate_limited");
  assert.equal((await s.get("token-b")).status, 200);
  for (let v = 0; v < 300; v++) assert.equal((await s.put("token-a", v, bytes(10))).status, 200);
  assert.equal((await s.put("token-a", 300, bytes(10))).status, 429);
  s.advance(86_400_000);
  assert.equal((await s.get("token-a")).status, 200);
  assert.equal((await s.put("token-a", 300, bytes(10))).status, 200);
});

test("the day's limits hold across server instances: the database counts too, so a second instance can't add more", async () => {
  const s = setup();
  // Vercel may run several instances; each one's own count stays under the limit here.
  const other = s.instance();
  const otherPut = (ifVersion: number) => other.PUT(s.call("PUT", "token-a", { ifVersion, iv: IV, ciphertext: bytes(10) }));
  let version = 0;
  for (let i = 0; i < SYNC_LIMITS.put; i++) {
    const res = await (i % 2 === 0 ? s.put("token-a", version, bytes(10)) : otherPut(version));
    assert.equal(res.status, 200);
    version = (await res.json()).version;
  }
  assert.equal((await s.put("token-a", version, bytes(10))).status, 429);
  assert.equal((await otherPut(version)).status, 429);
  for (let i = 0; i < SYNC_LIMITS.get; i++) assert.equal((await (i % 2 === 0 ? s.routes : other).GET(s.call("GET", "token-a"))).status, 200);
  assert.equal((await other.GET(s.call("GET", "token-a"))).status, 429);
  assert.equal((await s.get("token-b")).status, 200, "other accounts unaffected");
  s.advance(86_400_000);
  assert.equal((await other.GET(s.call("GET", "token-a"))).status, 200, "a new day (UTC)");
});

test("deleting the account removes the copy and the sign-in; the token then opens nothing", async () => {
  const s = setup();
  await s.put("token-a", 0);
  await s.put("token-b", 0);
  const res = await s.routes.DELETE(s.call("DELETE", "token-a", undefined, "/api/sync/account"));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { deleted: true });
  assert.deepEqual(s.deleted, [A]);
  assert.equal(s.rows.has(A), false);
  assert.equal(s.rows.has(B), true);
  assert.equal((await s.get("token-a")).status, 401);
});

test("without the project's settings on the server: 503, never a crash", async () => {
  const { GET, PUT } = await import("../app/api/sync/route");
  const { DELETE } = await import("../app/api/sync/account/route");
  const req = (method: string) => new Request("http://localhost/api/sync", { method, headers: { Authorization: "Bearer token-a" } });
  for (const res of [await GET(req("GET")), await PUT(req("PUT")), await DELETE(req("DELETE"))]) {
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error.code, "unavailable");
  }
});
