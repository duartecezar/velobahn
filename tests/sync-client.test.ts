// The app's side of sync (lib/sync-client.ts): turning it on (code, then a new key or the key that
// unlocks the copy), rounds on demand and 10 s after a change, never during a trip, signing out
// when the server no longer knows the account, and Sign out keeping the data. The sign-in and our
// server are stand-ins; the storage is a Map. Made-up email and data.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { HISTORY_KEY } from "../lib/history";
import { SAVED_PLACES_KEY } from "../lib/saved-places";
import { createSyncClient, type SyncAuth } from "../lib/sync-client";
import { groupedKey } from "../lib/sync-crypto";
import { TOMBSTONE_DAYS } from "../lib/sync-merge";
import { addTombstones, readSyncState, SYNC_KEY, TOMBSTONES_KEY } from "../lib/sync-state";

const T = Date.parse("2026-12-18T09:00:00Z");
const EMAIL = "rider@example.com";
const USER = "8a7d1c2e-0000-4000-8000-000000000001";
const trip = (id: string) => ({ id, from: "Start", to: "End", startedAt: "2026-12-01T08:00:00Z", endedAt: "2026-12-01T08:30:00Z", arrived: true, bikeM: 3000, transitM: 0, transitMin: 0, lines: [] });

type FakeServer = { blob: null | { version: number; iv: string; ciphertext: string }; status: number; calls: string[]; down?: boolean; hold?: (() => void)[] };

function setup(t: TestContext, server: FakeServer = { blob: null, status: 200, calls: [] }) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T });
  const data = new Map<string, string>();
  const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  let signedIn = false;
  const auth: SyncAuth = {
    sendCode: async () => ({ ok: true }),
    verifyCode: async (_email, code) => (code === "123456" ? ((signedIn = true), { ok: true, userId: USER }) : { ok: false, error: "wrong-code" }),
    token: async () => (signedIn ? "token" : null),
    signOut: async () => void (signedIn = false),
  };
  const fetch = async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    server.calls.push(`${method} ${url}`);
    if (server.down) throw new TypeError("Failed to fetch");
    // Held: answered only when the test lets it go.
    if (server.hold) await new Promise<void>((go) => server.hold!.push(go));
    if (server.status !== 200) return new Response("{}", { status: server.status });
    if (url === "/api/sync/account") return Response.json({ deleted: true });
    if (method === "GET") return Response.json({ blob: server.blob && { ...server.blob, updatedAt: new Date(T).toISOString() } });
    const body = JSON.parse(String(init.body));
    if ((server.blob?.version ?? 0) !== body.ifVersion) return new Response("{}", { status: 409 });
    server.blob = { version: body.ifVersion + 1, iv: body.iv, ciphertext: body.ciphertext };
    return Response.json({ version: server.blob.version });
  };
  let tripRunning = false;
  let online = true;
  const client = createSyncClient({ storage, auth, fetch, tripRunning: () => tripRunning, online: () => online });
  const changed: number[] = [];
  client.onChanged(() => changed.push(Date.now()));
  return { client, data, storage, server, changed, auth, setTrip: (on: boolean) => (tripRunning = on), setOnline: (on: boolean) => (online = on), flush: async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); } };
}

async function signIn(h: ReturnType<typeof setup>) {
  assert.deepEqual(await h.client.sendCode(EMAIL), { ok: true });
  assert.deepEqual(await h.client.verifyCode(EMAIL, "000000"), { ok: false, error: "wrong-code" });
  return h.client.verifyCode(EMAIL, "123456");
}

test("the first phone: a code, then a new key; sync is on only once the rider says it's saved", async (t) => {
  const h = setup(t);
  h.data.set(HISTORY_KEY, JSON.stringify([trip("a")]));
  const verified = await signIn(h);
  assert.equal(verified.ok && verified.next, "new-key");
  assert.equal(readSyncState(h.storage), null, "no key yet: sync is still off");
  const key = h.client.newKey();
  assert.match(groupedKey(key), /^([0-9A-Z]{4}-){6}[0-9A-Z]{4}$/);
  assert.deepEqual(await h.client.turnOnNew(key), { ok: true });
  const state = readSyncState(h.storage)!;
  assert.equal(state.email, EMAIL);
  assert.equal(state.key, key);
  assert.equal(state.lastVersion, 1);
  assert.equal(h.client.status().kind, "synced");
});

test("an account that already has data: only the key that unlocks it turns sync on", async (t) => {
  const first = setup(t);
  await signIn(first);
  const key = first.client.newKey();
  await first.client.turnOnNew(key);
  t.mock.timers.reset();

  const h = setup(t, first.server);
  h.data.set(SAVED_PLACES_KEY, JSON.stringify({ home: { id: "home", name: "Home", place: { id: "p", kind: "address", name: "Musterweg 1", lat: 52.5, lon: 13.4 } }, places: [], lists: [] }));
  const verified = await signIn(h);
  assert.equal(verified.ok && verified.next, "enter-key");
  assert.deepEqual(await h.client.turnOnExisting("AAAA-BBBB-CCCC-DDDD-EEEE-FFFF-GGGG"), { ok: false, error: "wrong-key" });
  assert.deepEqual(await h.client.turnOnExisting("not a key"), { ok: false, error: "wrong-key" });
  assert.equal(readSyncState(h.storage), null);
  assert.deepEqual(await h.client.turnOnExisting(groupedKey(key).toLowerCase()), { ok: true });
  assert.equal(readSyncState(h.storage)!.lastVersion, 2, "this phone's place went up");
});

test("10 s after a change, a round; never during a trip, where it waits for the trip's end", async (t) => {
  const h = setup(t);
  await signIn(h);
  await h.client.turnOnNew(h.client.newKey());
  const calls = h.server.calls.length;
  h.client.changedHere();
  t.mock.timers.tick(9_000);
  await h.flush();
  assert.equal(h.server.calls.length, calls);
  t.mock.timers.tick(1_000);
  await h.flush();
  assert.ok(h.server.calls.length > calls);

  h.setTrip(true);
  const during = h.server.calls.length;
  await h.client.syncNow();
  h.client.changedHere();
  t.mock.timers.tick(10_000);
  await h.flush();
  assert.equal(h.server.calls.length, during, "nothing asked during a trip");
  h.setTrip(false);
  await h.client.syncNow();
  assert.ok(h.server.calls.length > during);
});

test("back in the foreground: a round only when the last was 5 min ago or more", async (t) => {
  const h = setup(t);
  await signIn(h);
  await h.client.turnOnNew(h.client.newKey());
  const calls = h.server.calls.length;
  t.mock.timers.tick(4 * 60_000);
  await h.client.syncIfStale();
  assert.equal(h.server.calls.length, calls);
  t.mock.timers.tick(60_000);
  await h.client.syncIfStale();
  assert.ok(h.server.calls.length > calls);
});

test("no connection: paused, the data here as it was", async (t) => {
  const h = setup(t);
  await signIn(h);
  await h.client.turnOnNew(h.client.newKey());
  h.server.status = 503;
  h.data.set(HISTORY_KEY, JSON.stringify([trip("b")]));
  await h.client.syncNow();
  assert.deepEqual(h.client.status(), { kind: "paused", reason: "offline" });
  assert.equal(JSON.parse(h.data.get(HISTORY_KEY)!)[0].id, "b");
});

test("the server no longer knows the account (deleted on another phone): signed out here, the data stays", async (t) => {
  const h = setup(t);
  await signIn(h);
  await h.client.turnOnNew(h.client.newKey());
  h.data.set(HISTORY_KEY, JSON.stringify([trip("b")]));
  h.server.status = 401;
  await h.client.syncNow();
  assert.equal(h.data.has(SYNC_KEY), false);
  assert.equal(h.client.status().kind, "off");
  assert.equal(JSON.parse(h.data.get(HISTORY_KEY)!)[0].id, "b");
});

test("Sign out and Delete my account: only sync's entry goes; the trips stay on this phone", async (t) => {
  const h = setup(t);
  await signIn(h);
  const key = h.client.newKey();
  await h.client.turnOnNew(key);
  h.data.set(HISTORY_KEY, JSON.stringify([trip("b")]));
  const signOut = h.auth.signOut;
  let sessionAvailable = false;
  t.mock.method(h.auth, "signOut", async () => {
    sessionAvailable = h.data.has(SYNC_KEY);
    await signOut();
  });
  await h.client.signOut();
  assert.ok(sessionAvailable, "the auth adapter still needs its session to revoke it");
  assert.equal(h.data.has(SYNC_KEY), false);
  assert.equal(h.data.has(HISTORY_KEY), true);
  assert.equal(h.client.status().kind, "off");

  const again = await signIn(h);
  assert.equal(again.ok && again.next, "enter-key");
  assert.deepEqual(await h.client.turnOnExisting(key), { ok: true });
  assert.deepEqual(await h.client.deleteAccount(), { ok: true });
  assert.ok(h.server.calls.includes("DELETE /api/sync/account"));
  assert.equal(h.data.has(SYNC_KEY), false);
  assert.equal(h.data.has(HISTORY_KEY), true);
});

const placeEntry = (id: string, name: string) => ({ id, name, place: { id: `p-${id}`, kind: "address", name: "Musterweg 1", lat: 52.5, lon: 13.4 } });
const placeIds = (h: { data: Map<string, string> }) => JSON.parse(h.data.get(SAVED_PLACES_KEY)!).places.map((e: { id: string }) => e.id);

test("a place deleted here, then signed out with no connection: signed in again, it stays deleted, here and on the next phone", async (t) => {
  const h = setup(t);
  h.data.set(SAVED_PLACES_KEY, JSON.stringify({ places: [placeEntry("x", "Café"), placeEntry("y", "Park")], lists: [] }));
  await signIn(h);
  const key = h.client.newKey();
  await h.client.turnOnNew(key);
  // Deleted as the Planner does it: the place gone, and its tombstone.
  h.data.set(SAVED_PLACES_KEY, JSON.stringify({ places: [placeEntry("y", "Park")], lists: [] }));
  addTombstones(h.storage, ["place:x"], Date.now());
  h.server.down = true;
  h.setOnline(false);
  await h.client.signOut();
  assert.equal(h.data.has(SYNC_KEY), false);
  assert.equal(h.data.has(TOMBSTONES_KEY), true, "the deletion outlives sign out");

  h.server.down = false;
  h.setOnline(true);
  await signIn(h);
  assert.deepEqual(await h.client.turnOnExisting(key), { ok: true });
  assert.deepEqual(placeIds(h), ["y"]);
  t.mock.timers.reset();
  const next = setup(t, h.server);
  await signIn(next);
  assert.deepEqual(await next.client.turnOnExisting(key), { ok: true });
  assert.deepEqual(placeIds(next), ["y"], "the server's copy lost it too");
});

test("sign out: one last round first, only when online, and never longer than 5 s", async (t) => {
  const h = setup(t);
  await signIn(h);
  const key = h.client.newKey();
  await h.client.turnOnNew(key);
  h.data.set(HISTORY_KEY, JSON.stringify([trip("b")]));
  await h.client.signOut();
  assert.equal(h.server.calls.at(-1), "PUT /api/sync", "the change went up before signing out");
  assert.equal(h.client.status().kind, "off");

  // Offline: no round tried.
  await signIn(h);
  await h.client.turnOnExisting(key);
  const calls = h.server.calls.length;
  h.setOnline(false);
  await h.client.signOut();
  assert.equal(h.server.calls.length, calls);

  // A server that doesn't answer: signed out after 5 s anyway, and the round answered late turns nothing back on.
  h.setOnline(true);
  await signIn(h);
  await h.client.turnOnExisting(key);
  h.data.set(HISTORY_KEY, JSON.stringify([trip("b"), trip("c")]));
  h.server.hold = [];
  let done = false;
  const out = h.client.signOut().then(() => (done = true));
  const lateRound = h.client.syncNow();
  await h.flush();
  t.mock.timers.tick(4_900);
  await h.flush();
  assert.equal(done, false);
  t.mock.timers.tick(100);
  await out;
  assert.equal(h.client.status().kind, "off");
  assert.equal(readSyncState(h.storage), null);
  const held = h.server.hold;
  h.server.hold = undefined;
  held.forEach((go) => go());
  const dataAfterSignOut = new Map(h.data);
  await lateRound;
  assert.equal(h.server.calls.at(-1), "GET /api/sync", "the late round must not upload after sign out");
  assert.deepEqual(h.data, dataAfterSignOut, "the late round must not write any local data");
  assert.equal(h.client.status().kind, "off");
  assert.equal(readSyncState(h.storage), null, "and sync stays off");
  assert.equal(h.data.has(SYNC_KEY), false);
});

test("a trip starting while a fetch is pending prevents its merge and upload", async (t) => {
  const h = setup(t);
  await signIn(h);
  await h.client.turnOnNew(h.client.newKey());
  h.data.set(HISTORY_KEY, JSON.stringify([trip("new")]));
  h.server.hold = [];
  const round = h.client.syncNow();
  await h.flush();
  h.setTrip(true);
  const before = new Map(h.data);
  const held = h.server.hold;
  h.server.hold = undefined;
  held.forEach((go) => go());
  await round;
  assert.deepEqual(h.data, before);
  assert.equal(h.server.calls.at(-1), "GET /api/sync");
  h.setTrip(false);
  await h.client.syncNow();
  assert.equal(h.server.calls.at(-1), "PUT /api/sync");
});

test("deletions: kept only while sync is on, for 90 days, and for this account; Delete my account removes them", async (t) => {
  const h = setup(t);
  addTombstones(h.storage, ["place:x"], Date.now());
  assert.equal(h.data.has(TOMBSTONES_KEY), false, "sync off: no one to tell");
  await signIn(h);
  await h.client.turnOnNew(h.client.newKey());
  addTombstones(h.storage, ["place:old"], Date.now() - (TOMBSTONE_DAYS + 1) * 86_400_000);
  addTombstones(h.storage, ["place:x"], Date.now());
  const kept = JSON.parse(h.data.get(TOMBSTONES_KEY)!);
  assert.equal(kept.userId, readSyncState(h.storage)!.userId);
  assert.deepEqual(kept.tombstones.map((t: { id: string }) => t.id), ["place:x"]);
  assert.deepEqual(await h.client.deleteAccount(), { ok: true });
  assert.equal(h.data.has(TOMBSTONES_KEY), false);
  assert.equal(h.server.calls.at(-1), "DELETE /api/sync/account", "no round before deleting");
});

test("Delete my account cannot report success without a token to delete it", async (t) => {
  const h = setup(t);
  await signIn(h);
  await h.client.turnOnNew(h.client.newKey());
  addTombstones(h.storage, ["place:x"], T);
  const before = new Map(h.data);
  t.mock.method(h.auth, "token", async () => null);
  assert.deepEqual(await h.client.deleteAccount(), { ok: false, error: "offline" });
  assert.deepEqual(h.data, before, "keep the session and deletion history for retry");
  assert.ok(!h.server.calls.includes("DELETE /api/sync/account"));
  t.mock.restoreAll();
  h.server.status = 401;
  assert.deepEqual(await h.client.deleteAccount(), { ok: false, error: "offline" });
  assert.deepEqual(h.data, before, "an expired token is not proof of account deletion either");
});
