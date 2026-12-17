// One round of sync (v0.6): fetch the locked copy, unlock it, merge, write here what changed, and
// put the merged copy back with the version it was based on; on 409, again. Never during a trip.
// Two phones with their own storage and one fake server converge. Made-up data and ids.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEVICE_PREFS } from "../lib/device-prefs";
import { HISTORY_KEY, type TripRecord } from "../lib/history";
import { collect } from "../lib/move-data";
import { SAVED_PLACES_KEY, type SavedPlaces } from "../lib/saved-places";
import { DEFAULT_SETTINGS, SETTINGS_KEY } from "../lib/settings";
import { syncOnce, type Remote, type SyncApi } from "../lib/sync";
import { cryptoKeyFor, newSyncKey, unlock } from "../lib/sync-crypto";
import { addTombstones, clearSyncState, readSyncState, SYNC_KEY, writeSyncState, type SyncState } from "../lib/sync-state";

const T = Date.parse("2026-12-18T09:00:00Z");
const USER = "8a7d1c2e-0000-4000-8000-000000000001";
const place = (id: string) => ({ id: `p-${id}`, kind: "address" as const, name: `Musterweg ${id}`, lat: 52.5, lon: 13.4 });
const trip = (id: string, day: number): TripRecord => ({
  id, from: "Start", to: "End", startedAt: `2026-12-${String(day).padStart(2, "0")}T08:00:00Z`, endedAt: `2026-12-${String(day).padStart(2, "0")}T08:30:00Z`,
  arrived: true, bikeM: 3000, transitM: 0, transitMin: 0, lines: [],
});

class Phone {
  data = new Map<string, string>();
  getItem = (k: string) => this.data.get(k) ?? null;
  setItem = (k: string, v: string) => void this.data.set(k, v);
  removeItem = (k: string) => void this.data.delete(k);
  put(key: string, value: unknown) {
    this.data.set(key, JSON.stringify(value));
  }
  read<T>(key: string): T {
    return JSON.parse(this.data.get(key)!) as T;
  }
}

/** Our server, as the routes behave: a version, If-Version checked, 409 on a mismatch. */
class Server {
  blob: Remote | null = null;
  gets = 0;
  puts: number[] = [];
  beforePut?: () => Promise<unknown>;
  api(): SyncApi {
    return {
      get: async () => {
        this.gets++;
        return this.blob && { ...this.blob };
      },
      put: async (locked, ifVersion) => {
        const hook = this.beforePut;
        this.beforePut = undefined;
        if (hook) await hook();
        this.puts.push(ifVersion);
        if ((this.blob?.version ?? 0) !== ifVersion) return { ok: false, conflict: true };
        this.blob = { version: ifVersion + 1, iv: locked.iv, ciphertext: locked.ciphertext };
        return { ok: true, version: ifVersion + 1 };
      },
    };
  }
}

const SYNC_KEY_TEXT = newSyncKey();
function turnOn(phone: Phone): SyncState {
  const state: SyncState = { userId: USER, email: "rider@example.com", key: SYNC_KEY_TEXT, lastVersion: 0, tombstones: [] };
  writeSyncState(phone, state);
  return state;
}
async function sync(phone: Phone, server: Server, nowMs: number, tripRunning = false) {
  const state = readSyncState(phone)!;
  return syncOnce({ storage: phone, api: server.api(), state, cryptoKey: await cryptoKeyFor(state.key, state.userId), nowMs, tripRunning });
}
const synced = (phone: Phone) => {
  const { prefs: _, ...rest } = collect(phone);
  const settings = rest.settings && { ...rest.settings, lastBackupAt: undefined };
  return { ...rest, settings };
};

test("the first phone: its data goes up, locked; the server only holds a version and bytes", async () => {
  const phone = new Phone();
  phone.put(HISTORY_KEY, [trip("a", 1)]);
  phone.put(SAVED_PLACES_KEY, { home: { id: "home", name: "Home", place: place("1") }, places: [], lists: [] });
  turnOn(phone);
  const server = new Server();
  const result = await sync(phone, server, T);
  assert.deepEqual(result, { ok: true, changedHere: false, at: T });
  assert.deepEqual(server.puts, [0]);
  assert.deepEqual(Object.keys(server.blob!).sort(), ["ciphertext", "iv", "version"]);
  assert.ok(!Buffer.from(server.blob!.ciphertext, "base64").toString("latin1").includes("Musterweg"));
  const opened = await unlock(await cryptoKeyFor(SYNC_KEY_TEXT, USER), server.blob!);
  assert.ok(opened.ok);
  assert.equal(readSyncState(phone)!.lastVersion, 1);
  assert.equal(readSyncState(phone)!.lastSyncedAt, T);
  // Nothing changed since: fetched, nothing put.
  await sync(phone, server, T + 60_000);
  assert.deepEqual(server.puts, [0]);
});

test("two phones, offline edits on both: after a round each, they hold the same", async () => {
  const server = new Server();
  const a = new Phone();
  const b = new Phone();
  a.put(HISTORY_KEY, [trip("a1", 1)]);
  a.put(SAVED_PLACES_KEY, { places: [{ id: "x", name: "Café", place: place("x"), updatedAt: T - 9000 }, { id: "y", name: "Park", place: place("y"), updatedAt: T - 9000 }], lists: [] });
  a.put(SETTINGS_KEY, { ...DEFAULT_SETTINGS, speedKmh: 16, settingsUpdatedAt: T - 9000 });
  b.put(HISTORY_KEY, [trip("b1", 2)]);
  b.put(SETTINGS_KEY, { ...DEFAULT_SETTINGS, speedKmh: 21, lastBackupAt: "2026-12-10" });
  turnOn(a);
  turnOn(b);
  await sync(a, server, T);
  const onB = await sync(b, server, T + 1000);
  assert.ok(onB.ok && onB.changedHere);
  assert.equal(b.read<{ speedKmh: number; lastBackupAt: string }>(SETTINGS_KEY).speedKmh, 16, "B's settings had no time: A's");
  assert.equal(b.read<{ lastBackupAt: string }>(SETTINGS_KEY).lastBackupAt, "2026-12-10", "B's backup date stays B's");

  // Offline: A renames the café, B deletes the park and rides a trip, both change a setting.
  const placesA = a.read<SavedPlaces>(SAVED_PLACES_KEY);
  a.put(SAVED_PLACES_KEY, { ...placesA, places: placesA.places.map((e) => (e.id === "x" ? { ...e, name: "Café am Eck", updatedAt: T + 5000 } : e)) });
  a.put(SETTINGS_KEY, { ...a.read<object>(SETTINGS_KEY), ticket: "AB", settingsUpdatedAt: T + 5000 });
  const placesB = b.read<SavedPlaces>(SAVED_PLACES_KEY);
  b.put(SAVED_PLACES_KEY, { ...placesB, places: placesB.places.filter((e) => e.id !== "y") });
  addTombstones(b, ["place:y"], T + 6000);
  b.put(HISTORY_KEY, [trip("b2", 3), ...b.read<TripRecord[]>(HISTORY_KEY)]);
  b.put(SETTINGS_KEY, { ...b.read<object>(SETTINGS_KEY), speedKmh: 19, settingsUpdatedAt: T + 7000 });

  await sync(a, server, T + 10_000);
  await sync(b, server, T + 11_000);
  await sync(a, server, T + 12_000);
  assert.deepEqual(synced(a), synced(b));
  const places = a.read<SavedPlaces>(SAVED_PLACES_KEY).places;
  assert.deepEqual(places.map((e) => e.name), ["Café am Eck"]);
  assert.deepEqual(a.read<TripRecord[]>(HISTORY_KEY).map((r) => r.id), ["b2", "b1", "a1"]);
  assert.equal(a.read<{ speedKmh: number }>(SETTINGS_KEY).speedKmh, 19, "B changed its settings last, as one");
  // Converged: another round puts nothing.
  const puts = server.puts.length;
  await sync(a, server, T + 13_000);
  await sync(b, server, T + 14_000);
  assert.equal(server.puts.length, puts);
});

test("409: another phone put first; fetched again, merged again, put again", async () => {
  const server = new Server();
  const a = new Phone();
  const b = new Phone();
  a.put(HISTORY_KEY, [trip("a1", 1)]);
  b.put(HISTORY_KEY, [trip("b1", 2)]);
  turnOn(a);
  turnOn(b);
  await sync(a, server, T);
  a.put(HISTORY_KEY, [trip("a2", 3), trip("a1", 1)]);
  // Between B's fetch and B's put, A's new trip goes up.
  server.beforePut = () => sync(a, server, T + 500);
  const result = await sync(b, server, T + 1000);
  assert.ok(result.ok);
  assert.ok(server.gets >= 3);
  const opened = await unlock(await cryptoKeyFor(SYNC_KEY_TEXT, USER), server.blob!);
  assert.ok(opened.ok);
  const ids = ((opened.data as { keys: Record<string, TripRecord[]> }).keys[HISTORY_KEY]).map((r) => r.id);
  assert.deepEqual(ids, ["a2", "b1", "a1"]);
});

test("the wrong key: nothing is written here and nothing goes up", async () => {
  const server = new Server();
  const a = new Phone();
  a.put(HISTORY_KEY, [trip("a1", 1)]);
  turnOn(a);
  await sync(a, server, T);
  const b = new Phone();
  b.put(HISTORY_KEY, [trip("b1", 2)]);
  writeSyncState(b, { userId: USER, email: "rider@example.com", key: newSyncKey(), lastVersion: 0, tombstones: [] });
  const before = new Map(b.data);
  assert.deepEqual(await sync(b, server, T + 1000), { ok: false, error: "wrong-key" });
  assert.deepEqual(b.data, before);
  assert.deepEqual(server.puts, [0]);
});

test("never during a trip: not even asked", async () => {
  const server = new Server();
  const a = new Phone();
  turnOn(a);
  assert.deepEqual(await sync(a, server, T, true), { ok: false, error: "trip" });
  assert.equal(server.gets, 0);
});

test("no connection: a plain no, nothing changed here", async () => {
  const a = new Phone();
  a.put(HISTORY_KEY, [trip("a1", 1)]);
  turnOn(a);
  const before = new Map(a.data);
  const state = readSyncState(a)!;
  const api: SyncApi = { get: () => Promise.reject(new TypeError("fetch failed")), put: () => Promise.reject(new TypeError("fetch failed")) };
  assert.deepEqual(await syncOnce({ storage: a, api, state, cryptoKey: await cryptoKeyFor(state.key, USER), nowMs: T, tripRunning: false }), { ok: false, error: "offline" });
  assert.deepEqual(a.data, before);
});

test("the planner's choices: a change here since the last round wins over an older one there", async () => {
  const server = new Server();
  const a = new Phone();
  const b = new Phone();
  turnOn(a);
  turnOn(b);
  a.setItem(DEVICE_PREFS.rideMode, "bike");
  await sync(a, server, T);
  await sync(b, server, T + 1000);
  assert.equal(b.getItem(DEVICE_PREFS.rideMode), "bike");
  b.setItem(DEVICE_PREFS.rideMode, "any");
  await sync(b, server, T + 2000);
  await sync(a, server, T + 3000);
  assert.equal(a.getItem(DEVICE_PREFS.rideMode), "any");
  // The map's choices stay each phone's own.
  a.setItem(DEVICE_PREFS.map3d, "1");
  await sync(a, server, T + 4000);
  await sync(b, server, T + 5000);
  assert.equal(b.getItem(DEVICE_PREFS.map3d), null);
});

test("sign out: only the sync entry goes; the trips, places and settings stay on this phone", () => {
  const a = new Phone();
  a.put(HISTORY_KEY, [trip("a1", 1)]);
  a.put(SETTINGS_KEY, DEFAULT_SETTINGS);
  turnOn(a);
  const keys = [...a.data.keys()].filter((k) => k !== SYNC_KEY).sort();
  clearSyncState(a);
  assert.deepEqual([...a.data.keys()].sort(), keys);
  assert.equal(readSyncState(a), null);
  // No sync: deletions aren't kept.
  addTombstones(a, ["place:x"], T);
  assert.equal(a.getItem(SYNC_KEY), null);
});

test("the sync entry: anything damaged in it is dropped; a damaged key means sync is off", () => {
  const a = new Phone();
  a.setItem(SYNC_KEY, JSON.stringify({ userId: USER, email: "rider@example.com", key: SYNC_KEY_TEXT, lastVersion: "x", tombstones: [{ id: "place:x", at: T }, 7] }));
  const state = readSyncState(a)!;
  assert.equal(state.lastVersion, 0);
  assert.deepEqual(state.tombstones, [{ id: "place:x", at: T }]);
  a.setItem(SYNC_KEY, JSON.stringify({ userId: USER, email: "rider@example.com", key: "nope", lastVersion: 3, tombstones: [] }));
  assert.equal(readSyncState(a), null);
  a.setItem(SYNC_KEY, "{");
  assert.equal(readSyncState(a), null);
});
