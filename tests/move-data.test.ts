// Moving to velobahn.app: the code the old address copies, read back on the new one, and what
// adding it writes. Public places only; the trips are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Place } from "../lib/contract";
import { MAP_3D_KEY, MAP_NETWORK_KEY, RIDE_MODE_KEY } from "../lib/device-prefs";
import { HISTORY_KEY, parseHistory, type TripRecord } from "../lib/history";
import {
  applyMove,
  collect,
  decode,
  describe,
  describeAdded,
  encode,
  isEmpty,
  MOVED_KEY,
  movedNoticeShown,
  moveSide,
  planMove,
  planNote,
  setMovedNotice,
} from "../lib/move-data";
import { FIRST_PROFILE_KEY } from "../lib/profiles";
import { parseSavedPlaces, SAVED_PLACES_KEY, V1_STORAGE_KEY, type SavedPlaces } from "../lib/saved-places";
import { DEFAULT_SETTINGS, SETTINGS_KEY, type Settings } from "../lib/settings";

class Store {
  map = new Map<string, string>();
  constructor(entries: Record<string, unknown> = {}) {
    for (const [k, v] of Object.entries(entries)) this.map.set(k, typeof v === "string" ? v : JSON.stringify(v));
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  json(k: string) {
    return JSON.parse(this.map.get(k) ?? "null");
  }
}

const place = (id: string, name: string, lat: number, lon: number): Place => ({ id, kind: "place", name, lat, lon });
const TOR = place("p-tor", "Brandenburger Tor", 52.5163, 13.3777);
const ALEX = place("p-alex", "Alexanderplatz", 52.5219, 13.4132);
const TEMPELHOF = place("p-thf", "Tempelhofer Feld", 52.4731, 13.4039);
const SCHLOSS = place("p-sch", "Schloss Charlottenburg", 52.5209, 13.2957);

const OLD_PLACES: SavedPlaces = {
  home: { id: "home", name: "Home", place: ALEX },
  places: [
    { id: "a1", name: "Tor", icon: "🏛️", listId: "l1", place: TOR },
    { id: "a2", name: "Feld", place: TEMPELHOF },
  ],
  lists: [{ id: "l1", name: "Sights", icon: "📍" }],
};

function trip(id: string, day: number): TripRecord {
  return {
    id,
    from: "Brandenburger Tor",
    to: "Schloss Charlottenburg",
    startedAt: `2026-11-${String(day).padStart(2, "0")}T08:00:00.000Z`,
    endedAt: `2026-11-${String(day).padStart(2, "0")}T08:40:00.000Z`,
    arrived: true,
    bikeM: 3200,
    transitM: 6100,
    transitMin: 14,
    lines: ["S7"],
    track: [{ kind: "bike", points: [[13.3777, 52.5163], [13.3801, 52.5167]] }],
  };
}

const SETTINGS: Settings = { ...DEFAULT_SETTINGS, ticket: "AB", speedKmh: 15 };

function oldPhone() {
  return new Store({
    [SETTINGS_KEY]: SETTINGS,
    [SAVED_PLACES_KEY]: OLD_PLACES,
    [HISTORY_KEY]: [trip("t2", 20), trip("t1", 18)],
    [FIRST_PROFILE_KEY]: "least",
    [RIDE_MODE_KEY]: "any",
    [MAP_3D_KEY]: "1",
    // Not carried: the trip under way and the weather.
    "bike.trip": { itinerary: {} },
    "bike.weather.v3:52.52,13.40": { atMs: 0 },
  });
}

test("only the old address copies and only velobahn.app pastes", () => {
  assert.equal(moveSide("bike-project-lovat.vercel.app"), "old");
  assert.equal(moveSide("velobahn.app"), "new");
  assert.equal(moveSide("www.velobahn.app"), "new");
  assert.equal(moveSide("localhost"), null);
  assert.equal(moveSide("velobahn-git-main-duartecezar.vercel.app"), null);
});

test("a code holds the stored keys and reads back the same, as one line without a URL in it", async () => {
  const moved = collect(oldPhone());
  assert.deepEqual(Object.keys(moved.prefs).sort(), [MAP_3D_KEY, FIRST_PROFILE_KEY, RIDE_MODE_KEY].sort());
  const code = await encode(moved);
  assert.match(code, /^velobahn:z:[A-Za-z0-9+/]+=*$/);
  const back = await decode(code);
  assert.ok(back.ok);
  assert.deepEqual(back.moved, moved);
  assert.equal(describe(back.moved), "3 saved places · 2 trips · settings");
});

test("what a code holds, counted: one of each, and lists without places", () => {
  const one = { places: { home: OLD_PLACES.home, places: [], lists: [] }, history: [trip("t1", 18)], prefs: {} };
  assert.equal(describe(one), "1 saved place · 1 trip");
  assert.equal(describe({ places: { places: [], lists: OLD_PLACES.lists }, prefs: { [RIDE_MODE_KEY]: "bike" } }), "1 list · settings");
});

test("a code split over lines or with spaces around it, as a paste may bring it, still reads", async () => {
  const code = await encode(collect(oldPhone()));
  const pasted = `  ${code.slice(0, 40)}\n${code.slice(40)}\n`;
  assert.ok((await decode(pasted)).ok);
});

test("without compression in the browser, a plain base64 code reads too", async () => {
  const json = JSON.stringify({ v: 1, keys: { [RIDE_MODE_KEY]: "bike" } });
  const back = await decode(`velobahn:j:${btoa(json)}`);
  assert.ok(back.ok);
  assert.deepEqual(back.moved.prefs, { [RIDE_MODE_KEY]: "bike" });
});

test("old places stored only as v1 are carried as the app reads them", () => {
  const moved = collect(new Store({ [V1_STORAGE_KEY]: { home: ALEX } }));
  assert.equal(moved.places?.home?.place.name, "Alexanderplatz");
});

test("empty: nothing typed, and a phone with nothing kept", async () => {
  assert.deepEqual(await decode(""), { ok: false, error: "empty" });
  assert.deepEqual(await decode("  \n "), { ok: false, error: "empty" });
  const nothing = collect(new Store({ "bike.trip": {} }));
  assert.ok(isEmpty(nothing));
  assert.deepEqual(await decode(await encode(nothing)), { ok: false, error: "nothing" });
});

test("malformed: not ours, damaged, a wrong value, or from a later version; nothing is used", async () => {
  const wrap = (payload: unknown) => `velobahn:j:${btoa(JSON.stringify(payload))}`;
  const good = await encode(collect(oldPhone()));
  for (const code of [
    "hello",
    "https://velobahn.app",
    "velobahn:x:abc",
    "velobahn:z:not base64!",
    good.slice(0, good.length - 12),
    `velobahn:j:${btoa("{not json")}`,
    wrap([1, 2]),
    wrap({ v: 1 }),
    wrap({ v: 0, keys: {} }),
    wrap({ v: 1, keys: { [HISTORY_KEY]: { id: "t1" } } }),
    wrap({ v: 1, keys: { [SETTINGS_KEY]: "fast" } }),
    wrap({ v: 1, keys: { [SAVED_PLACES_KEY]: [] } }),
    wrap({ v: 1, keys: { [RIDE_MODE_KEY]: "train", [HISTORY_KEY]: [trip("t1", 18)] } }),
  ]) {
    assert.deepEqual(await decode(code), { ok: false, error: "not-a-code" }, code.slice(0, 60));
  }
  assert.deepEqual(await decode(wrap({ v: 2, keys: {} })), { ok: false, error: "newer" });
});

test("a damaged trip or place inside is dropped, as when the app loads its own", async () => {
  const code = `velobahn:j:${btoa(JSON.stringify({ v: 1, keys: { [HISTORY_KEY]: [trip("t1", 18), { id: "broken" }] } }))}`;
  const back = await decode(code);
  assert.ok(back.ok);
  assert.deepEqual(back.moved.history?.map((r) => r.id), ["t1"]);
});

test("into an empty new address: the same keys in the same shapes, read back by the app's own parsers", async () => {
  const back = await decode(await encode(collect(oldPhone())));
  assert.ok(back.ok);
  const here = new Store();
  const plan = planMove(here, back.moved);
  assert.deepEqual([plan.places, plan.trips, plan.settings], [{ added: 3, same: 0 }, { added: 2, same: 0 }, "added"]);
  assert.equal(planNote(plan), "");
  assert.ok(applyMove(here, plan));
  assert.deepEqual([...here.map.keys()].sort(), [SETTINGS_KEY, SAVED_PLACES_KEY, HISTORY_KEY, FIRST_PROFILE_KEY, RIDE_MODE_KEY, MAP_3D_KEY].sort());
  assert.deepEqual(parseSavedPlaces(here.json(SAVED_PLACES_KEY)), OLD_PLACES);
  assert.deepEqual(parseHistory(here.json(HISTORY_KEY)), [trip("t2", 20), trip("t1", 18)]);
  assert.deepEqual(here.json(SETTINGS_KEY), SETTINGS);
  assert.equal(here.getItem(FIRST_PROFILE_KEY), "least");
  assert.equal(here.getItem("bike.trip"), null);
});

test("merge: trips by id, places by id or by name nearby, lists by name; nothing here is replaced", async () => {
  const here = new Store({
    [SAVED_PLACES_KEY]: {
      home: { id: "home", name: "Home", place: SCHLOSS },
      places: [
        // The same id: the same place, left as it is here.
        { id: "a1", name: "Brandenburg Gate", place: TOR },
        // The same name 10 m away: the same place.
        { id: "x9", name: "feld ", place: { ...TEMPELHOF, id: "p-thf-2", lat: TEMPELHOF.lat + 0.00009 } },
      ],
      lists: [{ id: "mine", name: "sights", icon: "⭐" }],
    },
    [HISTORY_KEY]: [trip("t1", 18), trip("t3", 25)],
    [SETTINGS_KEY]: DEFAULT_SETTINGS,
  });
  const moved = collect(oldPhone());
  // One more place of the same name as one here, but far from it: another place.
  moved.places!.places.push({ id: "a3", name: "Feld", listId: "l1", place: ALEX });
  const plan = planMove(here, moved);
  assert.deepEqual([plan.places, plan.trips, plan.settings], [{ added: 1, same: 3 }, { added: 1, same: 1 }, "added"]);
  assert.equal(planNote(plan), "3 places and 1 trip are already here and stay as they are.");
  assert.equal(describeAdded(plan), "1 saved place · 1 trip · settings");
  assert.ok(applyMove(here, plan));
  const saved = parseSavedPlaces(here.json(SAVED_PLACES_KEY))!;
  assert.equal(saved.home?.place.name, "Schloss Charlottenburg");
  assert.deepEqual(saved.places.map((p) => [p.id, p.name, p.listId]), [["a1", "Brandenburg Gate", undefined], ["x9", "feld ", undefined], ["a3", "Feld", "mine"]]);
  assert.deepEqual(saved.lists.map((l) => l.id), ["mine"]);
  assert.deepEqual(parseHistory(here.json(HISTORY_KEY)).map((r) => r.id), ["t3", "t2", "t1"]);
  // Settings here were the defaults: the old address's come over, and so do its small choices.
  assert.deepEqual(here.json(SETTINGS_KEY), SETTINGS);
  assert.equal(here.getItem(FIRST_PROFILE_KEY), "least");
});

test("settings: a default here, stored or not, takes the old address's; a choice made here stays", () => {
  const moved = { settings: SETTINGS, prefs: { [MAP_NETWORK_KEY]: "0", [MAP_3D_KEY]: "1", [RIDE_MODE_KEY]: "bike" } };
  // The map stores its two switches on its first load: defaults, not choices.
  const fresh = new Store({ [MAP_NETWORK_KEY]: "1", [MAP_3D_KEY]: "0", [SETTINGS_KEY]: DEFAULT_SETTINGS });
  const plan = planMove(fresh, moved);
  assert.equal(plan.settings, "added");
  assert.deepEqual(plan.writes.map((w) => w.key).sort(), [SETTINGS_KEY, MAP_NETWORK_KEY, MAP_3D_KEY, RIDE_MODE_KEY].sort());
  applyMove(fresh, plan);
  assert.deepEqual([fresh.json(SETTINGS_KEY), fresh.getItem(MAP_NETWORK_KEY)], [SETTINGS, "0"]);
  // Changed here: kept, and said so.
  const own = new Store({ [MAP_NETWORK_KEY]: "0", [MAP_3D_KEY]: "1", [RIDE_MODE_KEY]: "bike", [SETTINGS_KEY]: { ...DEFAULT_SETTINGS, ticket: "ABC" } });
  const kept = planMove(own, moved);
  assert.deepEqual([kept.settings, kept.writes], ["kept", []]);
  assert.equal(planNote(kept), "Your settings here stay as they are.");
  // Settings changed here, the map still at its defaults: the settings stay, the map switches come over.
  const mixed = new Store({ [MAP_NETWORK_KEY]: "1", [SETTINGS_KEY]: { ...DEFAULT_SETTINGS, ticket: "ABC" } });
  const plan2 = planMove(mixed, moved);
  assert.deepEqual([plan2.settings, plan2.writes.map((w) => w.key).sort()], ["kept", [MAP_NETWORK_KEY, MAP_3D_KEY, RIDE_MODE_KEY].sort()]);
  assert.equal(describeAdded(plan2), "");
});

test("pasting the same code twice adds nothing the second time", async () => {
  const back = await decode(await encode(collect(oldPhone())));
  assert.ok(back.ok);
  const here = new Store();
  applyMove(here, planMove(here, back.moved));
  const before = new Map(here.map);
  const again = planMove(here, back.moved);
  assert.deepEqual([again.places, again.trips, again.settings, again.writes, again.history], [{ added: 0, same: 3 }, { added: 0, same: 2 }, "kept", [], null]);
  assert.equal(planNote(again), "3 places and 2 trips are already here and stay as they are. Your settings here stay as they are.");
  assert.equal(describeAdded(again), "");
  applyMove(here, again);
  assert.deepEqual(here.map, before);
});

test("storage that won't keep anything: false, so the rider is told", async () => {
  const back = await decode(await encode(collect(oldPhone())));
  assert.ok(back.ok);
  const blocked = {
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
    removeItem: () => {},
  };
  assert.equal(applyMove(blocked, planMove(blocked, back.moved)), false);
});

test("the old address's line: shown once the code is copied, until closed", () => {
  const store = new Store();
  assert.equal(movedNoticeShown(store), false);
  setMovedNotice(store, "copied");
  assert.equal(movedNoticeShown(store), true);
  setMovedNotice(store, "dismissed");
  assert.equal(movedNoticeShown(store), false);
  assert.equal(store.getItem(MOVED_KEY), "dismissed");
});

test("malformed imported dates are dropped without rejecting the good trips", async () => {
  const bad = { ...trip("bad", 19), startedAt: { toString: null, valueOf: null } };
  const keys = { [HISTORY_KEY]: [bad, trip("good", 20)] };
  const result = await decode(`velobahn:j:${btoa(JSON.stringify({ v: 1, keys }))}`);
  assert.ok(result.ok);
  assert.deepEqual(result.moved.history?.map((r) => r.id), ["good"]);
  assert.deepEqual(parseHistory(keys[HISTORY_KEY]).map((r) => r.id), ["good"]);
});

test("imported places keep only valid place fields, as a normal storage load does", async () => {
  const places = {
    places: [{ id: "alex", name: "Alexanderplatz", place: { ...ALEX, kind: {}, detail: { text: "bad" }, address: ["bad"], extra: "unused" } }],
    lists: [],
  };
  const result = await decode(`velobahn:j:${btoa(JSON.stringify({ v: 1, keys: { [SAVED_PLACES_KEY]: places } }))}`);
  assert.ok(result.ok);
  assert.deepEqual(result.moved.places?.places[0].place, ALEX);
  assert.deepEqual(parseSavedPlaces(places)?.places[0].place, ALEX);
});
