// Staying on past the station to get off at (owner, 2026-12-04): the trip finds a new route from
// the next station the train reaches. Public S-Bahn stations on the S3 east of Ostkreuz; the trip,
// times and fixes are made up.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg, PlanRequest } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { nextStationAhead, stationsOf, stayedOnText, type Station } from "../lib/stayed-on";
import { trainKey } from "../lib/train-status";
import { tripScreen } from "./trip-screen";

const OSTKREUZ: LonLat = [13.469221, 52.503116];
const KARLSHORST: LonLat = [13.525853, 52.481111];
const WUHLHEIDE: LonLat = [13.55418, 52.46882];
const KOEPENICK: LonLat = [13.58133, 52.45852];
const STATIONS: Station[] = [
  { name: "Ostkreuz", at: OSTKREUZ },
  { name: "Karlshorst", at: KARLSHORST },
  { name: "Wuhlheide", at: WUHLHEIDE },
  { name: "Köpenick", at: KOEPENICK },
];
/** `f` of the way from Karlshorst to Wuhlheide. */
const beyond = (f: number): LonLat => [KARLSHORST[0] + f * (WUHLHEIDE[0] - KARLSHORST[0]), KARLSHORST[1] + f * (WUHLHEIDE[1] - KARLSHORST[1])];

test("the stations come from the network file's points", () => {
  const file = {
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: { ref: "S3" }, geometry: { type: "MultiLineString", coordinates: [] } },
      { type: "Feature", properties: { name: "Wuhlheide", kind: "S" }, geometry: { type: "Point", coordinates: WUHLHEIDE } },
      { type: "Feature", properties: { kind: "S" }, geometry: { type: "Point", coordinates: KOEPENICK } },
    ],
  };
  assert.deepEqual(stationsOf(file), [{ name: "Wuhlheide", at: WUHLHEIDE }]);
  assert.deepEqual(stationsOf(null), []);
});

test("the next station: ahead of the train, away from the station passed; the one it stands at, if any", () => {
  // 600 m past Karlshorst, heading for Wuhlheide: not Karlshorst behind, nor Ostkreuz.
  assert.equal(nextStationAhead(STATIONS, KARLSHORST, beyond(0.25))?.name, "Wuhlheide");
  // Standing at Wuhlheide: that one.
  assert.equal(nextStationAhead(STATIONS, KARLSHORST, beyond(0.99))?.name, "Wuhlheide");
  // Past it: Köpenick.
  assert.equal(nextStationAhead(STATIONS, KARLSHORST, [13.565, 52.4646])?.name, "Köpenick");
  // Nothing within 4 km ahead: none.
  assert.equal(nextStationAhead([{ name: "Ostkreuz", at: OSTKREUZ }], KARLSHORST, beyond(0.25)), null);
});

test("what the banner says", () => {
  assert.equal(stayedOnText("Wuhlheide"), "You stayed on: new route from Wuhlheide");
  assert.equal(stayedOnText(null), "You stayed on: new route");
});

// ---- On the trip screen

const clock = (hhmmss: string) => Date.parse(`2026-12-07T${hhmmss}+01:00`);
const iso = (hhmmss: string) => new Date(clock(hhmmss)).toISOString();
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });
const START: LonLat = [13.46, 52.507];
const END: LonLat = [13.536, 52.474];
const s3: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S3",
  headsign: "Erkner",
  from: station("S Ostkreuz", OSTKREUZ),
  to: station("S Karlshorst (Berlin)", KARLSHORST),
  startTime: iso("15:30:00"),
  endTime: iso("15:36:00"),
  durationSec: 360,
  geometry: [OSTKREUZ, KARLSHORST],
  stops: [],
  realTime: true,
};
const bike = (from: LonLat, to: LonLat, start: string, end: string): Leg => ({
  mode: "BIKE",
  from: station("A", from),
  to: station("B", to),
  startTime: iso(start),
  endTime: iso(end),
  durationSec: (clock(end) - clock(start)) / 1000,
  geometry: [from, to],
  realTime: false,
});
const route: Itinerary = {
  startTime: iso("15:24:00"),
  endTime: iso("15:44:00"),
  durationSec: 20 * 60,
  transfers: 0,
  legs: [bike(START, OSTKREUZ, "15:24:00", "15:28:00"), s3, bike(KARLSHORST, END, "15:36:00", "15:44:00")],
};

function setup(t: TestContext, extra: Partial<Parameters<typeof tripScreen>[1]> = {}) {
  const plans: PlanRequest[] = [];
  const screen = tripScreen(t, {
    itinerary: route,
    destination: { ...station("Musterstraße 1", END), id: "end", kind: "address" },
    startMs: clock("15:24:00"),
    stations: STATIONS,
    onPlan: (req) => plans.push(req),
    ...extra,
  });
  return { ...screen, plans, at: (hhmmss: string) => screen.at(clock(hhmmss)) };
}

test("trip screen: still on the train 700 m past the station, a new route from the next one, timed for when the train gets there", async (t) => {
  const h = setup(t);
  await h.at("15:29:00");
  await h.fix(OSTKREUZ, 10, 0);
  await h.at("15:33:00");
  await h.fix([13.50, 52.491], 15, 15);
  await h.at("15:35:50");
  await h.fix(KARLSHORST, 10, 0);
  assert.match(h.text(), /Get off here/);
  assert.equal(h.plans.length, 0);
  // Off again at train speed: 300 m on is still the platform's end; 700 m on, the rider stayed on.
  await h.at("15:36:30");
  await h.fix(beyond(0.13), 10, 14);
  assert.equal(h.plans.length, 0);
  await h.at("15:36:45");
  await h.fix(beyond(0.3), 10, 14);
  assert.equal(h.plans.length, 1);
  const req = h.plans[0];
  assert.deepEqual([req.from.lon, req.from.lat], WUHLHEIDE);
  // Wuhlheide is about 1.6 km on: at 12 m/s, about 2 min 15 s, from 15:36:45.
  const reachSec = (Date.parse(req.time!) - clock("15:36:45")) / 1000;
  assert.ok(reachSec > 100 && reachSec < 200, `${reachSec} s`);
  assert.match(h.text(), /You stayed on: new route from Wuhlheide/);
  // Once only for this train.
  await h.at("15:37:00");
  await h.fix(beyond(0.4), 10, 14);
  assert.equal(h.plans.length, 1);
});

test("trip screen: a poor or old fix past the station asks for nothing", async (t) => {
  const h = setup(t);
  await h.at("15:35:50");
  await h.fix(KARLSHORST, 10, 0);
  await h.at("15:36:45");
  await h.fix(beyond(0.3), 150, 14);
  assert.equal(h.plans.length, 0);
});

for (const action of ["pause", "route", "end", "unmount", "stale"] as const) {
  test(`a pending next-station lookup is discarded after ${action}`, async (t) => {
    let answer!: (stations: Station[]) => void;
    const plans: PlanRequest[] = [];
    const h = tripScreen(t, {
      itinerary: route,
      destination: { ...station("S Wuhlheide", WUHLHEIDE), id: "end", kind: "stop" },
      startMs: clock("15:35:50"),
      transitStations: () => new Promise((resolve) => { answer = resolve; }),
      onPlan: (req) => plans.push(req),
    });
    await h.fix(KARLSHORST, 10, 0);
    await h.fix(beyond(0.3), 10, 14);
    if (action === "pause") {
      await h.click("Pause trip");
      await h.click("Resume");
    } else if (action === "route") h.route({ ...route });
    else if (action === "end") {
      await h.click("End");
      await h.click("End now");
    } else if (action === "unmount") h.unmount();
    else await h.at(clock("15:36:15"));
    answer(STATIONS);
    await h.settle();
    assert.equal(plans.length, 0);
    if (action === "pause" || action === "stale") {
      await h.fix(beyond(0.4), 10, 14);
      answer(STATIONS);
      await h.settle();
      assert.equal(plans.length, 1, "an abandoned lookup does not consume this train's reroute");
    }
  });
}

for (const action of ["pause", "end", "unmount"] as const) {
  test(`a new-route answer cannot revive a trip after ${action}`, async (t) => {
    let answer!: (response: { itineraries: Itinerary[] }) => void;
    let signal: AbortSignal | undefined;
    const h = tripScreen(t, {
      itinerary: route,
      destination: { ...station("S Wuhlheide", WUHLHEIDE), id: "end", kind: "stop" },
      startMs: clock("15:35:50"),
      stations: STATIONS,
      plan: (_, s) => { signal = s; return new Promise((resolve) => { answer = resolve; }); },
    });
    await h.fix(KARLSHORST, 10, 0);
    await h.fix(beyond(0.3), 10, 14);
    assert.ok(signal);
    if (action === "pause") {
      await h.click("Pause trip");
      await h.click("Resume");
    } else if (action === "end") {
      await h.click("End");
      await h.click("End now");
    } else h.unmount();
    assert.equal(signal.aborted, true);
    answer({ itineraries: [route] });
    await h.settle();
    assert.equal(h.rerouted.length, 0);
  });
}

test("near overlapping station points, pick the closest in either file order", () => {
  const platforms: Station[] = [{ name: "S Alexanderplatz", at: [13.411, 52.521] }, { name: "U Alexanderplatz", at: [13.412, 52.521] }];
  for (const points of [platforms, [...platforms].reverse()]) {
    assert.equal(nextStationAhead(points, OSTKREUZ, platforms[1].at)?.name, "U Alexanderplatz");
  }
});

test("automatic train reroutes respect the shared cooldown after a route replacement", async (t) => {
  const plans: PlanRequest[] = [];
  const next = { ...route, legs: route.legs.map(l => l.mode === "TRANSIT" ? { ...l, startTime: iso("15:31:00") } : l) };
  const h = tripScreen(t, {
    itinerary: route,
    destination: { ...station("S Wuhlheide", WUHLHEIDE), id: "end", kind: "stop" },
    startMs: clock("15:35:50"),
    stations: STATIONS,
    onPlan: req => { plans.push(req); },
    plan: async () => ({ itineraries: [next] }),
  });
  await h.fix(KARLSHORST, 10, 0);
  await h.fix(beyond(0.3), 10, 14);
  assert.equal(plans.length, 1);
  await h.at(clock("15:35:55"));
  await h.fix(beyond(0.4), 10, 14);
  assert.equal(plans.length, 1);
  await h.at(clock("15:36:20"));
  await h.fix(beyond(0.5), 10, 14);
  assert.equal(plans.length, 2);
});

// Once per train, across a reload (roadmap, 2026-12-17): the trip is saved with the trains that already
// asked (components/Planner.tsx, the saved trip's `rerouted`), and the trip screen starts from them.
// The first ride's answer fails, as when the planner has no route: still a new route asked, not to ask again.
const DOWN = { plan: () => Promise.reject(new Error("no route")) };

async function stayOn(h: ReturnType<typeof setup>) {
  await h.at("15:29:00");
  await h.fix(OSTKREUZ, 10, 0);
  await h.at("15:33:00");
  await h.fix([13.50, 52.491], 15, 15);
  await h.at("15:35:50");
  await h.fix(KARLSHORST, 10, 0);
  await h.at("15:36:45");
  await h.fix(beyond(0.3), 10, 14);
  await h.settle();
  await h.settle();
}

test("trip screen: stayed on, once per train across a reload; another train still asks once", async (t) => {
  await t.test("the train that asked is reported, for the saved trip", async (t) => {
    const h = setup(t, DOWN);
    await stayOn(h);
    assert.equal(h.plans.length, 1);
    assert.deepEqual(h.trainsRerouted, [trainKey(s3)]);
  });
  await t.test("after the reload, the same train past the same point asks nothing", async (t) => {
    const h = setup(t, { rerouted: [trainKey(s3)] });
    await stayOn(h);
    assert.equal(h.plans.length, 0);
    assert.doesNotMatch(h.text(), /You stayed on/);
    assert.deepEqual(h.trainsRerouted, []);
  });
  await t.test("another train saved on the trip doesn't stop this one", async (t) => {
    const h = setup(t, { ...DOWN, rerouted: ["U5@2026-12-07T14:10:00.000Z"] });
    await stayOn(h);
    assert.equal(h.plans.length, 1);
    assert.deepEqual(h.trainsRerouted, [trainKey(s3)]);
  });
});
