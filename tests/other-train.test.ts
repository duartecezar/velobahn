// On another train than ours, after the lines split (owner, 2026-12-16; roadmap: option A of item 11):
// a firm fix at train speed well off our train's line asks for a new route from the next station
// that train reaches. The S3 and the S7 share the track to Ostkreuz and split east of it: the S3 to
// Rummelsburg and Karlshorst, the S7 to Nöldnerplatz and Lichtenberg. Public stations, coordinates
// rounded; the trip, times and fixes are made up.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg, PlanRequest } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { otherTrainText, type Station } from "../lib/stayed-on";
import { buildTrack, locate, onAnotherTrain, type Gps } from "../lib/trip";
import { trainKey } from "../lib/train-status";
import { tripScreen } from "./trip-screen";

const WARSCHAUER: LonLat = [13.4491, 52.5059];
const OSTKREUZ: LonLat = [13.4692, 52.5031];
const RUMMELSBURG: LonLat = [13.4785, 52.5012];
const BBF_RUMMELSBURG: LonLat = [13.4965, 52.4935];
const KARLSHORST: LonLat = [13.5259, 52.4811];
const NOELDNERPLATZ: LonLat = [13.4857, 52.5037];
const LICHTENBERG: LonLat = [13.4985, 52.5101];
const STATIONS: Station[] = [
  { name: "Warschauer Straße", at: WARSCHAUER },
  { name: "Ostkreuz", at: OSTKREUZ },
  { name: "Rummelsburg", at: RUMMELSBURG },
  { name: "Betriebsbahnhof Rummelsburg", at: BBF_RUMMELSBURG },
  { name: "Karlshorst", at: KARLSHORST },
  { name: "Nöldnerplatz", at: NOELDNERPLATZ },
  { name: "Lichtenberg", at: LICHTENBERG },
];
/** `f` of the way from Nöldnerplatz to Lichtenberg, on the S7. */
const onS7 = (f: number): LonLat => [NOELDNERPLATZ[0] + f * (LICHTENBERG[0] - NOELDNERPLATZ[0]), NOELDNERPLATZ[1] + f * (LICHTENBERG[1] - NOELDNERPLATZ[1])];

const clock = (hhmmss: string) => Date.parse(`2026-12-07T${hhmmss}+01:00`);
const iso = (hhmmss: string) => new Date(clock(hhmmss)).toISOString();
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });
const START: LonLat = [13.44, 52.509];
const END: LonLat = [13.536, 52.474];
const s3: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S3",
  headsign: "Erkner",
  from: station("S+U Warschauer Str. (Berlin)", WARSCHAUER),
  to: station("S Karlshorst (Berlin)", KARLSHORST),
  startTime: iso("15:30:00"),
  endTime: iso("15:39:00"),
  durationSec: 540,
  geometry: [WARSCHAUER, OSTKREUZ, RUMMELSBURG, BBF_RUMMELSBURG, KARLSHORST],
  stops: [
    { name: "S Ostkreuz Bhf (Berlin)", lat: OSTKREUZ[1], lon: OSTKREUZ[0], arrival: iso("15:32:00"), departure: iso("15:32:30") },
    { name: "S Rummelsburg (Berlin)", lat: RUMMELSBURG[1], lon: RUMMELSBURG[0], arrival: iso("15:34:00"), departure: iso("15:34:30") },
    { name: "S Betriebsbahnhof Rummelsburg (Berlin)", lat: BBF_RUMMELSBURG[1], lon: BBF_RUMMELSBURG[0], arrival: iso("15:36:00"), departure: iso("15:36:30") },
  ],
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
  endTime: iso("15:47:00"),
  durationSec: 23 * 60,
  transfers: 0,
  legs: [bike(START, WARSCHAUER, "15:24:00", "15:28:00"), s3, bike(KARLSHORST, END, "15:39:00", "15:47:00")],
};
const track = buildTrack(route);
const FIRM: Gps = { fresh: true, firm: true, speedMps: 14 };

test("off our line at train speed: on another train, only by a firm fix well off the line, out of the stations", () => {
  const at = (p: LonLat, accuracyM = 10) => onAnotherTrain(track, locate(track, p, 1, 14, accuracyM), p, FIRM, accuracyM);
  // Between Nöldnerplatz and Lichtenberg: about 1 km off the S3.
  assert.equal(at(onS7(0.5)), 1);
  // Nöldnerplatz is about 450 m off it; with a 100 m fix, surely 350 m.
  assert.equal(at(NOELDNERPLATZ), 1);
  assert.equal(at(NOELDNERPLATZ, 100), 1);
  // On the shared track and on our branch: nothing.
  assert.equal(at([13.459, 52.5045]), null);
  assert.equal(at([13.487, 52.4975]), null);
  // An old or poor fix, or standing: nothing.
  const p = locate(track, onS7(0.5), 1, 14, 10);
  assert.equal(onAnotherTrain(track, p, onS7(0.5), { fresh: true, firm: false, speedMps: 14 }, 10), null);
  assert.equal(onAnotherTrain(track, p, onS7(0.5), { fresh: true, firm: true, speedMps: 3 }, 10), null);
  // Near the station to get off at, staying on decides (lib/trip.ts, stayedOn).
  assert.equal(at([13.5259, 52.4848]), null);
});

test("what the banner says", () => {
  assert.equal(otherTrainText("Lichtenberg"), "You're on another train: new route from Lichtenberg");
  assert.equal(otherTrainText(null), "You're on another train: new route");
});

test("another train needs 300 m beyond even a precise fix's error", () => {
  const position = onS7(0.5);
  const p = locate(track, position, 1, 14, 30);
  assert.equal(onAnotherTrain(track, { ...p, offRouteM: 320 }, position, FIRM, 30), null);
  assert.equal(onAnotherTrain(track, { ...p, offRouteM: 331 }, position, FIRM, 30), 1);
  assert.equal(onAnotherTrain(track, { ...p, offRouteM: 350 }, position, FIRM, 50), null);
});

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

test("trip screen: an S7 taken for the S3, a new route from the next S7 station once past the split", async (t) => {
  const h = setup(t);
  await h.at("15:29:50");
  await h.fix(WARSCHAUER, 10, 0);
  await h.at("15:31:00");
  await h.fix([13.459, 52.5045], 10, 15);
  await h.at("15:32:40");
  await h.fix([13.4735, 52.5034], 10, 12);
  assert.equal(h.plans.length, 0, "just past Ostkreuz, still beside the S3");
  await h.at("15:33:30");
  await h.fix(onS7(0.3), 10, 14);
  await h.at("15:33:40");
  await h.fix(onS7(0.5), 10, 14);
  assert.equal(h.plans.length, 1);
  assert.deepEqual([h.plans[0].from.lon, h.plans[0].from.lat], LICHTENBERG);
  assert.match(h.text(), /You're on another train: new route from Lichtenberg/);
  // Once only for this train.
  await h.at("15:33:50");
  await h.fix(onS7(0.8), 10, 14);
  assert.equal(h.plans.length, 1);
});

test("trip screen: a poor fix off the line asks for nothing", async (t) => {
  const h = setup(t);
  await h.at("15:29:50");
  await h.fix(WARSCHAUER, 10, 0);
  await h.at("15:33:30");
  await h.fix(onS7(0.3), 150, 14);
  await h.at("15:33:40");
  await h.fix(onS7(0.5), 150, 14);
  assert.equal(h.plans.length, 0);
});

// Once per train, across a reload (roadmap, 2026-12-17): the trip is saved with the trains that already
// asked (components/Planner.tsx, the saved trip's `rerouted`), and the trip screen starts from them.
// The first ride's answer fails, as when the planner has no route: still a new route asked, not to ask again.
const DOWN = { plan: () => Promise.reject(new Error("no route")) };

async function onTheS7(h: ReturnType<typeof setup>) {
  await h.at("15:29:50");
  await h.fix(WARSCHAUER, 10, 0);
  await h.at("15:31:00");
  await h.fix([13.459, 52.5045], 10, 15);
  await h.at("15:33:30");
  await h.fix(onS7(0.3), 10, 14);
  await h.at("15:33:40");
  await h.fix(onS7(0.5), 10, 14);
  await h.settle();
  await h.settle();
}

test("trip screen: on another train, once per train across a reload; another train still asks once", async (t) => {
  await t.test("the train that asked is reported, for the saved trip", async (t) => {
    const h = setup(t, DOWN);
    await onTheS7(h);
    assert.equal(h.plans.length, 1);
    assert.deepEqual(h.trainsRerouted, [trainKey(s3)]);
  });
  await t.test("after the reload, the same train off the line asks nothing", async (t) => {
    const h = setup(t, { rerouted: [trainKey(s3)] });
    await onTheS7(h);
    assert.equal(h.plans.length, 0);
    assert.doesNotMatch(h.text(), /another train/);
  });
  await t.test("another train saved on the trip doesn't stop this one", async (t) => {
    const h = setup(t, { ...DOWN, rerouted: ["U5@2026-12-07T14:10:00.000Z"] });
    await onTheS7(h);
    assert.equal(h.plans.length, 1);
  });
});
