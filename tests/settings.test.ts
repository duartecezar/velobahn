// Settings (v0.4): the bike and its speed, and the train types left out. Defaults and storage,
// the speed reaching the minutes the app works out itself, and trip suggestions without the
// types left out. The searches themselves are in tests/plan-settings-server.test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BikeRoute, Itinerary, Leg, OtherTrain } from "../lib/contract";
import { planQuery } from "../lib/contract";
import { legViaElevator } from "../lib/elevator-legs";
import { withFewerCobbles } from "../lib/fewer-cobbles";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  parseSettings,
  SETTINGS_KEY,
  speedMps,
  speedText,
  stepSpeed,
  storeSettings,
  withAvoided,
  withBike,
} from "../lib/settings";
import { buildTrack, estimateArrival, locate } from "../lib/trip";
import { offeredTrains, rolledOnTrain } from "../lib/trip-trains";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

test("settings: nothing stored is today's app, and damaged values fall back one by one", () => {
  assert.deepEqual(DEFAULT_SETTINGS, { bike: "normal", speedKmh: 13.3, avoid: [], ticket: "none", elevators: "any" });
  assert.deepEqual(parseSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings("garbage"), DEFAULT_SETTINGS);
  assert.deepEqual(parseSettings({ bike: "cargo", speedKmh: 40, avoid: "tram", ticket: "ABCD" }), DEFAULT_SETTINGS);
  // An e-bike with no speed gets the e-bike's.
  assert.deepEqual(parseSettings({ bike: "ebike" }), { bike: "ebike", speedKmh: 17, avoid: [], ticket: "none", elevators: "required" });
  assert.deepEqual(parseSettings({ bike: "normal", speedKmh: 15.25, avoid: ["tram", "tram", "bus", "ubahn"], ticket: "AB" }), {
    bike: "normal",
    speedKmh: 15.3,
    avoid: ["tram", "ubahn"],
    ticket: "AB",
    elevators: "any",
  });
  // Settings stored before the bike ticket existed: none, as by default.
  assert.equal(parseSettings({ bike: "ebike", speedKmh: 18, avoid: [] }).ticket, "none");
  // Every type left out would leave no train: none is.
  assert.deepEqual(parseSettings({ avoid: ["sbahn", "ubahn", "regional", "tram"] }).avoid, []);
});

test("settings: one key in this browser, read back; blocked or broken storage is the default", (t) => {
  const storage = memoryStorage();
  (globalThis as { localStorage?: unknown }).localStorage = storage;
  t.after(() => delete (globalThis as { localStorage?: unknown }).localStorage);
  assert.deepEqual(loadSettings(), DEFAULT_SETTINGS);
  const mine = { bike: "ebike" as const, speedKmh: 18.5, avoid: ["regional" as const], ticket: "ABC" as const, elevators: "required" as const };
  assert.equal(storeSettings(mine), true);
  assert.equal(SETTINGS_KEY, "bike-project:settings:v1");
  assert.deepEqual([...storage.data.keys()], [SETTINGS_KEY]);
  assert.deepEqual(loadSettings(), mine);
  storage.data.set(SETTINGS_KEY, "{not json");
  assert.deepEqual(loadSettings(), DEFAULT_SETTINGS);
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.deepEqual(loadSettings(), DEFAULT_SETTINGS);
  assert.equal(storeSettings(mine), false);
});

test("speed: each bike's default, half-km/h steps within 8–25, and a reset", () => {
  assert.deepEqual(withBike(DEFAULT_SETTINGS, "ebike"), { bike: "ebike", speedKmh: 17, avoid: [], ticket: "none", elevators: "required" });
  assert.equal(withBike({ ...DEFAULT_SETTINGS, speedKmh: 20 }, "normal").speedKmh, 13.3);
  assert.equal(stepSpeed(13.3, 1), 13.5);
  assert.equal(stepSpeed(13.3, -1), 13);
  assert.equal(stepSpeed(13.5, 1), 14);
  assert.equal(stepSpeed(8, -1), 8);
  assert.equal(stepSpeed(25, 1), 25);
  assert.equal(stepSpeed(24.8, 1), 25);
  assert.equal(speedText(13.3), "13.3 km/h");
  assert.equal(speedText(17), "17 km/h");
  // 13.3 km/h is the 3.69 m/s Transitous was always asked for.
  assert.equal(speedMps(13.3).toFixed(2), "3.69");
  assert.equal(speedMps(17).toFixed(2), "4.72");
});

test("train types: any can be left out, never the last one", () => {
  let s = withAvoided(DEFAULT_SETTINGS, "tram", true)!;
  s = withAvoided(s, "sbahn", true)!;
  assert.deepEqual(s.avoid, ["sbahn", "tram"]);
  s = withAvoided(s, "regional", true)!;
  assert.equal(withAvoided(s, "ubahn", true), null, "the last one stays on");
  assert.deepEqual(withAvoided(s, "tram", false)!.avoid, ["sbahn", "regional"]);
});

test("the search carries the speed and the types left out", () => {
  const q = new URLSearchParams(planQuery({ from: { lat: 52.5, lon: 13.4 }, to: { lat: 52.51, lon: 13.41 }, speedKmh: 17, avoid: ["tram", "regional"] }));
  assert.equal(q.get("speed"), "17");
  assert.equal(q.get("avoid"), "regional,tram");
  const plain = new URLSearchParams(planQuery({ from: { lat: 52.5, lon: 13.4 }, to: { lat: 52.51, lon: 13.41 } }));
  assert.equal(plain.has("speed"), false);
  assert.equal(plain.has("avoid"), false);
});

// Going east along one line of latitude, about 68 m per 0.001° of longitude.
const LAT = 52.5;
const T0 = Date.parse("2026-11-20T09:00:00Z");
const iso = (m: number) => new Date(T0 + m * 60_000).toISOString();
const at = (lon: number, dLat = 0): [number, number] => [lon, LAT + dLat];
const bike = (fromLon: number, toLon: number, startMin: number, endMin: number, extra: Partial<Leg> = {}): Leg => ({
  mode: "BIKE",
  from: { name: "A", lat: LAT, lon: fromLon },
  to: { name: "B", lat: LAT, lon: toLon },
  startTime: iso(startMin),
  endTime: iso(endMin),
  durationSec: (endMin - startMin) * 60,
  geometry: [at(fromLon), at(toLon)],
  realTime: false,
  ...extra,
});

test("the speed reaches the app's own minutes: a way round the cobblestones, the way to an elevator, and the trip's time left", () => {
  // A 3.4 km leg with 2 km of cobblestones, alone: 15 min at 13.3 km/h; the way round is 3.6 km.
  const leg = bike(13.0, 13.05, 0, 15, { cobblestonesM: 2000 });
  const it: Itinerary = { startTime: leg.startTime, endTime: leg.endTime, durationSec: 900, transfers: 0, legs: [leg] };
  const round: BikeRoute = { geometry: [at(13.0), at(13.025, 0.002), at(13.05)], lengthM: 3600, cobblestonesM: 0, steps: [] };
  assert.equal(withFewerCobbles(it, 0, round, T0)!.legs[0].durationSec, Math.round(3600 / 3.69));
  assert.equal(withFewerCobbles(it, 0, round, T0, speedMps(17))!.legs[0].durationSec, Math.round(3600 / speedMps(17)));
  // 120 m more to an elevator: 33 s at 13.3, 25 s at 17.
  const toLift = bike(13.0, 13.03, 0, 10, { elevator: { lat: LAT + 0.0009, lon: 13.03 } });
  const piece: BikeRoute = { geometry: [at(13.03), at(13.03, 0.0009)], lengthM: 100, cobblestonesM: 0, steps: [] };
  const work = { kind: "route" as const, cutM: 2040, from: at(13.03), to: at(13.03, 0.0009) };
  const slow = legViaElevator(toLift, true, work, piece)!;
  const fast = legViaElevator(toLift, true, work, piece, speedMps(17))!;
  assert.ok(slow.durationSec - toLift.durationSec > fast.durationSec - toLift.durationSec);
  // In trip mode the time left goes by the leg's own pace, which the search planned at the rider's speed.
  const planned17 = bike(13.0, 13.05, 0, 0, { durationSec: Math.round(3390 / speedMps(17)) });
  const track = buildTrack({ startTime: iso(0), endTime: iso(12), durationSec: 720, transfers: 0, legs: [planned17] });
  const halfway = locate(track, at(13.025), 0, 4.7, 8);
  const left = estimateArrival(track, halfway, T0, { fresh: true, speedMps: 4.7 }).atMs - T0;
  assert.ok(Math.abs(left / 1000 - 1695 / speedMps(17)) < 5, `${left / 1000} s left`);
});

test("trip suggestions never offer a type left out; ours stays, and boarding still sees them all", () => {
  const ours: Leg = {
    ...bike(13.0, 13.1, 12, 24),
    mode: "TRANSIT",
    transitMode: "SUBURBAN",
    lineName: "S42",
    startTime: iso(12),
  };
  const train = (line: string, mode: string, leaves: number): OtherTrain => ({
    line,
    mode,
    time: iso(leaves),
    scheduledTime: iso(leaves),
    arrival: iso(leaves + 12),
    cancelled: false,
  });
  const trains = [train("S42", "SUBURBAN", 12), train("RE1", "REGIONAL_RAIL", 14), train("U5", "SUBWAY", 16), train("S41", "SUBURBAN", 18)];
  assert.deepEqual(offeredTrains(ours, trains, []), trains);
  const offered = offeredTrains(ours, trains, ["regional", "sbahn"]);
  assert.deepEqual(offered.map((t) => t.line), ["S42", "U5"]);
  // Ours gone: the next one offered is the U5, not the earlier RE1.
  assert.equal(rolledOnTrain(ours, offered, Date.parse(iso(13.5)))?.line, "U5");
  assert.equal(rolledOnTrain(ours, trains, Date.parse(iso(13.5)))?.line, "RE1");
});
