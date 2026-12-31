// The check at Start (v0.7.0, v0.7.1): the BVG's answer for the first train hands the trip screen
// its notices, or the bus that replaces it, as startNotice; nothing for a train without either.
// Made-up places and answers; the station is public.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg, Place } from "../lib/contract";
import { startLog } from "../lib/history";
import type { TrainCheck } from "../lib/train-status";
import { componentHarness } from "./component-harness";

const T0 = Date.parse("2027-01-09T08:50:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const from: Place = { id: "start", kind: "address", name: "Musterweg 1", lat: 52.52, lon: 13.28 };
const to: Place = { id: "end", kind: "address", name: "Beispielweg 2", lat: 52.5, lon: 13.3 };
const westend = { name: "S Westend", lat: 52.51814, lon: 13.28476 };
const halensee = { name: "S Halensee", lat: 52.4964, lon: 13.2903 };
const s42: Leg = {
  mode: "TRANSIT", transitMode: "SUBURBAN", lineName: "S42", headsign: "Ringbahn S42", from: westend, to: halensee,
  startTime: iso(12), endTime: iso(18), durationSec: 360, realTime: true, geometry: [[13.28476, 52.51814], [13.2903, 52.4964]],
};
const itinerary: Itinerary = {
  startTime: iso(0), endTime: iso(25), durationSec: 1500, transfers: 0,
  legs: [
    { mode: "BIKE", from, to: westend, startTime: iso(0), endTime: iso(10), durationSec: 600, realTime: false, geometry: [[13.28, 52.52], [13.28476, 52.51814]] },
    s42,
    { mode: "BIKE", from: halensee, to, startTime: iso(18), endTime: iso(25), durationSec: 420, realTime: false, geometry: [[13.2903, 52.4964], [13.3, 52.5]] },
  ],
};

function setup(t: TestContext, check: TrainCheck, o: { settings?: object; offered?: boolean } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 });
  const log = { ...startLog("Start", "End", T0), pausedMs: 0 };
  const data = new Map([["bike.trip", JSON.stringify({ itinerary, itineraries: [itinerary], selected: 0, from, to, log })]]);
  if (o.settings) data.set("bike-project:settings:v1", JSON.stringify(o.settings));
  const globals = {
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) },
    document: { addEventListener() {}, removeEventListener() {}, visibilityState: "visible" },
    window: { addEventListener() {}, removeEventListener() {} },
    navigator: {},
  };
  const restore: (() => void)[] = [];
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restore.push(() => { if (old) Object.defineProperty(globalThis, key, old); else Reflect.deleteProperty(globalThis, key); });
  }
  const asked: string[] = [];
  const counted: { it: Itinerary; usageCounts: boolean }[] = [];
  const children = ["AddressInput", "HistorySheet", "ItineraryList", "SavedPlacesSheet", "ReportSheet", "SettingsSheet", "StationSheet", "TicketReminder", "TimeControl", "WeatherChip"];
  const host = componentHarness("Planner", "Planner", {
    ...Object.fromEntries(children.map((name) => [`./${name}`, { [name]: name }])),
    "./station-card": { stationPlace: () => to },
    "./RouteMap": { RouteMap: "RouteMap", BERLIN: [13.4, 52.5] },
    "./TripPanel": { TripPanel: "TripPanel", askCompassPermission: async () => {} },
    "./use-wake-lock": { useWakeLock: () => "off" },
    "./use-where-i-am": { useWhereIAm: () => null },
    "@/lib/elevator-legs": { elevatorLegs: () => [], viaElevators: async (route: Itinerary) => route },
    // What the Start hands the usage counts (lib/usage-client.ts decides whether anything goes).
    "@/lib/usage-client": { sendStartCounts: (it: Itinerary, settings: { usageCounts?: true }) => void counted.push({ it, usageCounts: settings.usageCounts === true }) },
    "@/lib/sync-auth": { syncOffered: o.offered ?? false },
    "@/lib/api-client": {
      compareWithoutBike: async () => ({ minutes: 30 }),
      trainStatus: async (leg: Leg) => (asked.push(leg.lineName ?? ""), check),
    },
  });
  t.after(() => { host.unmount(); restore.forEach((fn) => fn()); });
  host.render({});
  return { host, asked, counted };
}

async function start(h: ReturnType<typeof setup>) {
  h.host.find("TripPanel").onEnd();
  h.host.render({});
  await h.host.find("ItineraryList").onStart();
  h.host.render({});
  const panel = h.host.find("TripPanel");
  assert.ok(panel, "the trip started");
  assert.deepEqual(h.asked, ["S42"], "the one check at Start");
  return panel.startNotice;
}

test("Start: a bus replaces the first train, and the trip screen gets it as its first banner", async (t) => {
  const notice = await start(setup(t, { status: "unknown", replacementBus: true }));
  assert.equal(notice?.leg.lineName, "S42");
  assert.equal(notice?.replacementBus, true);
  assert.deepEqual(notice?.notices, []);
});

test("Start: the first train's notices are handed on; a train with neither gives none", async (t) => {
  const notices = [{ id: "1", summary: "No Stop: S Westend", text: "The S42 does not stop at S Westend." }];
  const notice = await start(setup(t, { status: "running", notices }));
  assert.deepEqual(notice?.notices, notices);
  assert.equal(notice?.replacementBus, undefined);
});

test("Start: a train with neither notices nor a bus gives no banner", async (t) => {
  assert.equal(await start(setup(t, { status: "running" })), null);
});

test("Start hands the started route and the settings to the usage counts, once; the switch is off unless turned on (v0.8.0)", async (t) => {
  const h = setup(t, { status: "running" });
  await start(h);
  assert.equal(h.counted.length, 1);
  assert.equal(h.counted[0].it.legs[1].lineName, "S42");
  assert.equal(h.counted[0].usageCounts, false);
});

test("Start with the switch on hands it on (v0.8.0)", async (t) => {
  const h = setup(t, { status: "running" }, { settings: { usageCounts: true } });
  await start(h);
  assert.deepEqual(h.counted.map((c) => c.usageCounts), [true]);
});

function shownText(h: ReturnType<typeof setup>): string {
  h.host.find("TripPanel").onEnd();
  const tree = h.host.render({});
  const all: string[] = [];
  const walk = (n: any): void => {
    if (n == null || typeof n === "boolean") return;
    if (typeof n !== "object") return void all.push(String(n));
    if (Array.isArray(n)) return n.forEach(walk);
    walk(n.props?.children);
  };
  walk(tree);
  return all.join(" ");
}

test("'Report a problem' isn't under the routes without the app's database (v0.8.0)", (t) => {
  assert.doesNotMatch(shownText(setup(t, { status: "running" }, { offered: false })), /Report a problem/);
});

test("'Report a problem' is under the routes with the app's database (v0.8.0)", (t) => {
  assert.match(shownText(setup(t, { status: "running" }, { offered: true })), /Report a problem/);
});

test("D5: Report from Settings opens over Settings, which stays; closing it leaves Settings; focus goes back to the tapped button, else the gear", (t) => {
  const h = setup(t, { status: "running" }, { offered: true });
  h.host.find("TripPanel").onEnd();
  h.host.render({});
  const gear = { focus() {} };
  h.host.button("Settings").ref.current = gear;
  h.host.button("Settings").onClick();
  h.host.render({});
  const tapped = { focus() {} };
  h.host.find("SettingsSheet").onReport(tapped);
  h.host.render({});
  assert.ok(h.host.find("SettingsSheet"), "Settings stays open, behind");
  const report = h.host.find("ReportSheet");
  assert.ok(report);
  assert.equal(report.returnFocus.opener, tapped, "the button Settings handed on, as tapped");
  assert.equal(report.returnFocus.fallback(), gear);
  report.onClose();
  h.host.render({});
  assert.ok(!h.host.find("ReportSheet"));
  assert.ok(h.host.find("SettingsSheet"), "closing Report closes only Report");
});

test("D5: Report from under the routes: the tapped button is kept from its event; Find route only as the fallback", (t) => {
  const h = setup(t, { status: "running" }, { offered: true });
  h.host.find("TripPanel").onEnd();
  h.host.render({});
  const findRoute = { focus() {} };
  h.host.button("Find route").ref.current = findRoute;
  const tapped = { focus() {} };
  h.host.button("Report a problem").onClick({ currentTarget: tapped });
  h.host.render({});
  assert.ok(!h.host.find("SettingsSheet"));
  assert.equal(h.host.find("ReportSheet").returnFocus.opener, tapped);
  assert.equal(h.host.find("ReportSheet").returnFocus.fallback(), findRoute);
});

test("D3: under the routes, the GPS note says where things are kept; the sync sentence only where sync is offered", (t) => {
  const GPS =
    "Start follows you on the map with GPS. We use your location to find a route from where you are or to reroute you. To avoid cobblestones, we send the start and end of that bike leg to BRouter. History saves the path you rode on this device.";
  const local = shownText(setup(t, { status: "running" }, { offered: false }));
  assert.ok(local.includes(GPS));
  assert.doesNotMatch(local, /sync|never sent anywhere|only on this device/);
});

test("D3: where sync is offered, the GPS note adds the locked copy on the server", (t) => {
  const text = shownText(setup(t, { status: "running" }, { offered: true }));
  assert.match(text, /History saves the path you rode on this device\. With sync on, Velobahn also saves a locked copy on the server\./);
});
