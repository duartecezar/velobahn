// Once per train, across a reload (roadmap, 2026-12-17): the trains that already asked for a new
// route (stayed on, another train) are kept in the saved trip, under its own key, not in a new one.
// A trip saved before has none; anything else in the field is dropped; End removes it with the trip.
// Made-up places and keys.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Place } from "../lib/contract";
import { startLog } from "../lib/history";
import { componentHarness } from "./component-harness";

const T0 = Date.parse("2026-12-17T09:00:00Z");
const from: Place = { id: "start", kind: "address", name: "Musterweg 1", lat: 52.5, lon: 13 };
const to: Place = { id: "end", kind: "address", name: "Beispielweg 2", lat: 52.51, lon: 13.01 };
const itinerary: Itinerary = {
  startTime: new Date(T0).toISOString(), endTime: new Date(T0 + 1800_000).toISOString(), durationSec: 1800, transfers: 0,
  legs: [{ mode: "BIKE", from, to, startTime: new Date(T0).toISOString(), endTime: new Date(T0 + 1800_000).toISOString(),
    durationSec: 1800, realTime: false, geometry: [[13, 52.5], [13.01, 52.51]] }],
};
const S3 = "S3@2026-12-17T09:10:00.000Z";
const S7 = "S7@2026-12-17T09:20:00.000Z";

function setup(t: TestContext, extra: Record<string, unknown> = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 + 600_000 });
  const saved = JSON.stringify({ itinerary, itineraries: [itinerary], selected: 0, from, to, log: startLog("Start", "End", T0), ...extra });
  const data = new Map([["bike.trip", saved]]);
  const globals = {
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) },
    document: { addEventListener() {}, removeEventListener() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    navigator: {},
  };
  const restore: (() => void)[] = [];
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restore.push(() => { if (old) Object.defineProperty(globalThis, key, old); else Reflect.deleteProperty(globalThis, key); });
  }
  const children = ["AddressInput", "HistorySheet", "ItineraryList", "SavedPlacesSheet", "ReportSheet", "SettingsSheet", "StationSheet", "TicketReminder", "TimeControl", "WeatherChip"];
  const host = componentHarness("Planner", "Planner", {
    ...Object.fromEntries(children.map((name) => [`./${name}`, { [name]: name }])),
    "./station-card": { stationPlace: () => to },
    "./RouteMap": { RouteMap: "RouteMap", BERLIN: [13.4, 52.5] },
    "./TripPanel": { TripPanel: "TripPanel", askCompassPermission: async () => {} },
    "./use-wake-lock": { useWakeLock: () => "off" },
    "./use-where-i-am": { useWhereIAm: () => null },
    "@/lib/api-client": { compareWithoutBike: async () => ({ minutes: 30 }) },
  });
  t.after(() => { host.unmount(); restore.forEach((fn) => fn()); });
  host.render({});
  const panel = () => host.find("TripPanel");
  const stored = () => {
    const raw = data.get("bike.trip");
    return raw ? JSON.parse(raw) : null;
  };
  return { host, data, saved, panel, stored, render: () => host.render({}) };
}

test("a trip saved before has no trains: it loads as it was", (t) => {
  const h = setup(t);
  assert.equal(h.panel().rerouted, undefined);
  assert.deepEqual(h.panel().itinerary, itinerary);
  assert.equal("rerouted" in h.stored(), false);
});

test("the trains saved with the trip go to the trip screen after a reload", (t) => {
  const h = setup(t, { rerouted: [S3, S7] });
  assert.deepEqual(h.panel().rerouted, [S3, S7]);
});

test("anything but strings in the field is dropped, and only the last 20 are kept", async (t) => {
  await t.test("not a list", (t) => {
    const h = setup(t, { rerouted: "S3@x" });
    assert.equal(h.panel().rerouted, undefined);
    assert.deepEqual(h.panel().itinerary, itinerary, "the trip itself still loads");
  });
  await t.test("a list with other things in it", (t) => {
    const h = setup(t, { rerouted: [S3, 5, null, { key: S7 }, ["x"], S7] });
    assert.deepEqual(h.panel().rerouted, [S3, S7]);
  });
  await t.test("nothing left", (t) => {
    const h = setup(t, { rerouted: [1, 2] });
    assert.equal(h.panel().rerouted, undefined);
  });
  await t.test("too many", (t) => {
    const many = Array.from({ length: 30 }, (_, i) => `S${i}@x`);
    const h = setup(t, { rerouted: many });
    assert.deepEqual(h.panel().rerouted, many.slice(-20));
  });
});

test("a train that asked is saved with the trip at once, kept through the new route, once each", (t) => {
  const h = setup(t);
  h.panel().onTrainRerouted(S3);
  assert.deepEqual(h.stored().rerouted, [S3]);
  // The new route that train's mistake brought: the trip is saved again, with the trains kept.
  const next = { ...itinerary, endTime: new Date(T0 + 2400_000).toISOString() };
  h.panel().onReroute(next);
  h.render();
  assert.deepEqual(h.stored().rerouted, [S3]);
  assert.equal(h.stored().itinerary.endTime, next.endTime);
  h.panel().onTrainRerouted(S7);
  h.panel().onTrainRerouted(S3);
  assert.deepEqual(h.stored().rerouted, [S3, S7]);
});

test("End removes the trains with the trip", (t) => {
  const h = setup(t, { rerouted: [S3] });
  h.panel().onEnd();
  h.render();
  assert.equal(h.data.has("bike.trip"), false);
  assert.equal(h.host.find("TripPanel"), undefined);
});
