import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Place } from "../lib/contract";
import { startLog } from "../lib/history";
import { componentHarness } from "./component-harness";

const T0 = Date.parse("2026-11-20T09:00:00Z");
const from: Place = { id: "start", kind: "address", name: "Musterweg 1", lat: 52.5, lon: 13 };
const to: Place = { id: "end", kind: "address", name: "Beispielweg 2", lat: 52.51, lon: 13.01 };
const itinerary: Itinerary = {
  startTime: new Date(T0).toISOString(), endTime: new Date(T0 + 600_000).toISOString(), durationSec: 600, transfers: 0,
  legs: [{ mode: "BIKE", from, to, startTime: new Date(T0).toISOString(), endTime: new Date(T0 + 600_000).toISOString(),
    durationSec: 600, realTime: false, geometry: [[13, 52.5], [13.01, 52.51]] }],
};
function setup(t: TestContext, paused: boolean, extraMocks: Record<string, unknown> = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 + 4 * 3600_000 });
  const log = { ...startLog("Start", "End", T0), ...(paused ? { pausedAt: T0 + 60_000 } : { pausedMs: 4 * 3600_000 }) };
  const data = new Map([["bike.trip", JSON.stringify({ itinerary, itineraries: [itinerary], selected: 0, from, to, log })]]);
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
  let compares = 0;
  const api = { compareWithoutBike: async () => { compares++; return { minutes: 30 }; } };
  const children = ["AddressInput", "HistorySheet", "ItineraryList", "SavedPlacesSheet", "ReportSheet", "SettingsSheet", "StationSheet", "TicketReminder", "TimeControl", "WeatherChip"];
  const host = componentHarness("Planner", "Planner", {
    ...Object.fromEntries(children.map((name) => [`./${name}`, { [name]: name }])),
    "./station-card": { stationPlace: () => to },
    "./RouteMap": { RouteMap: "RouteMap", BERLIN: [13.4, 52.5] },
    "./TripPanel": { TripPanel: "TripPanel", askCompassPermission: async () => {} },
    "./use-wake-lock": { useWakeLock: () => "off" },
    "./use-where-i-am": { useWhereIAm: () => null },
    "@/lib/api-client": api,
    ...extraMocks,
  });
  t.after(() => { host.unmount(); restore.forEach((fn) => fn()); });
  host.render({});
  return { host, data, compares: () => compares };
}

test("reloading a paused trip extends its expiry and defers the comparison until Resume", async (t) => {
  const h = setup(t, true);
  assert.ok(h.host.find("TripPanel"), "a four-hour pause survives the three-hour expiry");
  assert.equal(h.host.find("TripPanel").clock.pausedAt, T0 + 60_000);
  assert.equal(h.compares(), 0, "no /plan comparison while paused");
  h.host.find("TripPanel").onResume();
  h.host.render({});
  assert.equal(h.compares(), 1);
  await Promise.resolve();
  h.host.render({});
  assert.equal(h.compares(), 1);
  assert.equal(JSON.parse(h.data.get("bike.trip")!).log.withoutBikeMin, 30);
});

test("Start cannot revive results cleared while the elevator route is pending", async (t) => {
  let finish!: (route: Itinerary) => void;
  const h = setup(t, false, {
    "@/lib/elevator-legs": { elevatorLegs: () => [], viaElevators: () => new Promise<Itinerary>((resolve) => { finish = resolve; }) },
  });
  h.host.find("TripPanel").onEnd();
  h.host.render({});
  const started = h.host.find("ItineraryList").onStart();
  await Promise.resolve();
  h.host.render({});
  h.host.button("Settings").onClick();
  h.host.render({});
  const sheet = h.host.find("SettingsSheet");
  sheet.onChange({ ...sheet.settings, speedKmh: 20 });
  h.host.render({});
  finish(itinerary);
  await started;
  h.host.render({});
  assert.equal(h.host.find("TripPanel"), undefined);
  assert.equal(h.data.has("bike.trip"), false, "discarded routes must not be persisted as a new trip");
});

test("repeated Start taps share one start while its elevator route is pending", async (t) => {
  let calls = 0;
  let finish!: (route: Itinerary) => void;
  const h = setup(t, false, {
    "@/lib/elevator-legs": { elevatorLegs: () => [], viaElevators: () => { calls++; return new Promise<Itinerary>((resolve) => { finish = resolve; }); } },
  });
  h.host.find("TripPanel").onEnd();
  h.host.render({});
  const onStart = h.host.find("ItineraryList").onStart;
  const first = onStart();
  const second = onStart();
  await Promise.resolve();
  assert.equal(calls, 1);
  finish(itinerary);
  await Promise.all([first, second]);
  h.host.render({});
  assert.ok(h.host.find("TripPanel"));
});
