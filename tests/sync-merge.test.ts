// Merging this phone's data with the synced copy (v0.6): trips by id, saved places and lists by id
// with the last change winning, the settings as one, deletions as tombstones kept 90 days. The
// copy's order and, on a tie, the copy win, so phones agree after one round. Made-up data.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEVICE_PREFS } from "../lib/device-prefs";
import type { TripRecord } from "../lib/history";
import type { SavedPlaces } from "../lib/saved-places";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { EMPTY_SYNC, fromSyncPayload, mergeSync, toSyncPayload, TOMBSTONE_DAYS, type SyncData } from "../lib/sync-merge";

const T = Date.parse("2026-12-18T09:00:00Z");
const DAY = 86_400_000;
const place = (id: string) => ({ id: `p-${id}`, kind: "address" as const, name: `Musterweg ${id}`, lat: 52.5, lon: 13.4 });
const entry = (id: string, name: string, updatedAt?: number) => ({ id, name, place: place(id), ...(updatedAt ? { updatedAt } : {}) });
const trip = (id: string, startedAt: string, extra: Partial<TripRecord> = {}): TripRecord => ({
  id, from: "Start", to: "End", startedAt, endedAt: startedAt.replace("T08", "T09"),
  arrived: true, bikeM: 3000, transitM: 0, transitMin: 0, lines: [], ...extra,
});
const data = (over: Partial<SyncData>): SyncData => ({ ...EMPTY_SYNC, ...over });
const places = (over: Partial<SavedPlaces>): SavedPlaces => ({ places: [], lists: [], ...over });

test("trips: the union by id, newest first; a trip marked later wins its mark; addresses found on either side stay", () => {
  const a = trip("a", "2026-12-01T08:00:00Z");
  const b = trip("b", "2026-12-02T08:00:00Z");
  const c = trip("c", "2026-12-03T08:00:00Z");
  const merged = mergeSync(data({ history: [c, a] }), data({ history: [b, a] }), T);
  assert.deepEqual(merged.history.map((r) => r.id), ["c", "b", "a"]);

  const markedHere = { ...a, work: true as const, workAt: T - 1000 };
  const unmarkedThere = { ...a, workAt: T - 500, fromAddress: "Musterweg 1, 10115 Berlin" };
  const one = mergeSync(data({ history: [markedHere] }), data({ history: [unmarkedThere] }), T).history[0];
  assert.equal(one.work, undefined, "unmarked later, on the other phone");
  assert.equal(one.fromAddress, "Musterweg 1, 10115 Berlin");
  const other = mergeSync(data({ history: [{ ...markedHere, workAt: T }] }), data({ history: [unmarkedThere] }), T).history[0];
  assert.equal(other.work, true);
  assert.equal(other.fromAddress, "Musterweg 1, 10115 Berlin");
});

test("saved places: by id, the last change wins; a fixed place too; on a tie, the copy", () => {
  const here = places({ home: entry("home", "Home", T - 100), places: [entry("x", "Café", T - 50), entry("y", "Park")], lists: [{ id: "l", name: "Food", icon: "🍜", updatedAt: T - 10 }] });
  const there = places({ home: entry("home", "Home", T - 200), places: [entry("x", "Café alt", T - 60), entry("y", "Park alt"), entry("z", "Kino", T - 5)], lists: [{ id: "l", name: "Essen", icon: "🍜", updatedAt: T - 20 }] });
  const merged = mergeSync(data({ places: here }), data({ places: there }), T).places!;
  assert.equal(merged.home?.updatedAt, T - 100);
  assert.deepEqual(merged.places.map((e) => e.name), ["Café", "Park alt", "Kino"], "the copy's order; y untimed on both: the copy");
  assert.equal(merged.lists[0].name, "Food");
});

test("the fixed places shown: the last change wins; never changed on either side, both phones' together", () => {
  const merged = (a: SavedPlaces, b: SavedPlaces) => mergeSync(data({ places: a }), data({ places: b }), T).places!.shownSlots;
  assert.deepEqual(merged(places({ shownSlots: ["work"] }), places({ shownSlots: ["gym"] })), ["work", "gym"]);
  assert.deepEqual(merged(places({ shownSlots: ["work"], shownUpdatedAt: T }), places({ shownSlots: ["gym"], shownUpdatedAt: T - 1 })), ["work"]);
  assert.equal(merged(places({ shownUpdatedAt: T }), places({ shownSlots: ["gym"], shownUpdatedAt: T - 1 })), undefined);
});

test("settings: as one, the last change wins; this phone's backup dates stay its own and never travel", () => {
  const here = { ...DEFAULT_SETTINGS, speedKmh: 15, settingsUpdatedAt: T - 100, lastBackupAt: "2026-12-17" };
  const there = { ...DEFAULT_SETTINGS, speedKmh: 20, ticket: "AB" as const, settingsUpdatedAt: T - 50 };
  const merged = mergeSync(data({ settings: here }), data({ settings: there }), T).settings!;
  assert.equal(merged.speedKmh, 20);
  assert.equal(merged.ticket, "AB");
  assert.equal(merged.lastBackupAt, "2026-12-17");
  const sent = toSyncPayload(data({ settings: here })) as { keys: Record<string, { lastBackupAt?: string }> };
  assert.equal(sent.keys["bike-project:settings:v1"].lastBackupAt, undefined);
  // Older here: the copy's; newer here: this phone's.
  assert.equal(mergeSync(data({ settings: { ...here, settingsUpdatedAt: T } }), data({ settings: there }), T).settings!.speedKmh, 15);
  // Only one side has settings: those.
  assert.equal(mergeSync(data({ settings: here }), data({}), T).settings!.speedKmh, 15);
});

test("the planner's and the map's choices are each phone's own: never sent, and ignored in a copy that has them", () => {
  const payload = toSyncPayload(data({ settings: { ...DEFAULT_SETTINGS }, history: [trip("a", "2026-12-01T08:00:00Z")] })) as Record<string, unknown> & { keys: Record<string, unknown> };
  assert.deepEqual(Object.keys(payload.keys).sort(), ["bike-project:history:v1", "bike-project:settings:v1"]);
  assert.equal("prefsAt" in payload, false);
  // A copy put by step 1's build, with the choices in it: read without them.
  const older = { ...payload, keys: { ...payload.keys, [DEVICE_PREFS.rideMode]: "bike", [DEVICE_PREFS.firstProfile]: "least", [DEVICE_PREFS.map3d]: "1" }, prefsAt: { [DEVICE_PREFS.rideMode]: T } };
  const read = fromSyncPayload(older);
  assert.ok(read.ok);
  assert.equal("prefs" in read.data, false);
  assert.deepEqual(read.data, fromSyncPayload(payload).ok && (fromSyncPayload(payload) as { data: SyncData }).data);
});

test("tombstones: a deletion beats an older record, even one with no time; a place saved again after it stays", () => {
  const there = places({ home: entry("home", "Home"), places: [entry("x", "Café", T - 100), entry("y", "Park", T - 100)], lists: [{ id: "l", name: "Food", icon: "🍜" }] });
  const tombstones = [{ id: "place:home", at: T - 50 }, { id: "place:x", at: T - 50 }, { id: "list:l", at: T - 50 }, { id: "place:y", at: T - 200 }];
  const merged = mergeSync(data({ tombstones }), data({ places: there }), T);
  assert.equal(merged.places?.home, undefined);
  assert.deepEqual(merged.places?.places.map((e) => e.id), ["y"], "y was saved again after its deletion");
  assert.deepEqual(merged.places?.lists, []);
  assert.deepEqual(merged.tombstones.map((t) => t.id).sort(), ["list:l", "place:home", "place:x", "place:y"]);
  // A trip can be deleted the same way, by when it ended or was last marked.
  const trips = mergeSync(data({ tombstones: [{ id: "trip:a", at: T }] }), data({ history: [trip("a", "2026-12-01T08:00:00Z")] }), T);
  assert.deepEqual(trips.history, []);
});

test("tombstones are kept 90 days, then forgotten", () => {
  const old = { id: "place:x", at: T - (TOMBSTONE_DAYS + 1) * DAY };
  const recent = { id: "place:y", at: T - (TOMBSTONE_DAYS - 1) * DAY };
  assert.deepEqual(mergeSync(data({ tombstones: [old, recent] }), data({ tombstones: [{ id: "place:y", at: T - 5 * DAY }] }), T).tombstones, [{ id: "place:y", at: T - 5 * DAY }]);
});

test("merging twice changes nothing; the copy merged with itself is itself", () => {
  const here = data({
    settings: { ...DEFAULT_SETTINGS, speedKmh: 15, settingsUpdatedAt: T - 100 },
    places: places({ home: entry("home", "Home", T - 100), places: [entry("x", "Café", T - 50)], shownSlots: ["gym"] }),
    history: [trip("a", "2026-12-01T08:00:00Z"), trip("c", "2026-12-03T08:00:00Z", { work: true, workAt: T - 9 })],
    tombstones: [{ id: "place:q", at: T - 40 }],
  });
  const there = data({
    settings: { ...DEFAULT_SETTINGS, speedKmh: 20, settingsUpdatedAt: T - 200 },
    places: places({ places: [entry("z", "Kino", T - 5), entry("q", "Gone", T - 70)], lists: [{ id: "l", name: "Food", icon: "🍜" }], shownSlots: ["work"] }),
    history: [trip("b", "2026-12-02T08:00:00Z")],
    tombstones: [],
  });
  const once = mergeSync(here, there, T);
  assert.deepEqual(mergeSync(once, there, T), once);
  assert.deepEqual(mergeSync(once, once, T), once);
  assert.deepEqual(mergeSync(there, there, T), mergeSync(EMPTY_SYNC, there, T));
});

test("the payload: the backup's own format plus tombstones, read back as it was; a newer one is refused", () => {
  const sample = data({
    settings: { ...DEFAULT_SETTINGS, speedKmh: 15, settingsUpdatedAt: T - 100 },
    places: places({ home: entry("home", "Home", T - 100) }),
    history: [trip("a", "2026-12-01T08:00:00Z")],
    tombstones: [{ id: "place:q", at: T - 40 }],
  });
  const payload = toSyncPayload(sample) as { v: number; keys: object };
  assert.equal(payload.v, 1);
  assert.deepEqual(fromSyncPayload(JSON.parse(JSON.stringify(payload))), { ok: true, data: sample });
  assert.deepEqual(fromSyncPayload(toSyncPayload(EMPTY_SYNC)), { ok: true, data: EMPTY_SYNC });
  assert.deepEqual(fromSyncPayload({ ...payload, v: 2 }), { ok: false, error: "newer" });
  assert.deepEqual(fromSyncPayload("hello"), { ok: false, error: "not-a-copy" });
  // Damaged tombstones are dropped one at a time.
  const damaged = fromSyncPayload({ ...payload, tombstones: [{ id: "place:q", at: T }, { id: 5, at: T }, { id: "x", at: "now" }, "y"] });
  assert.ok(damaged.ok && damaged.data.tombstones.length === 1);
});
