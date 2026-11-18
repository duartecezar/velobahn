// Finding the rider's train on the BVG's departure board, and when to ask. Made-up departures.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import {
  bvgProduct,
  findOurTrain,
  pickStop,
  placeKey,
  sameDirection,
  trainCheckDue,
  trainKey,
  type BvgDeparture,
  type BvgStop,
} from "../lib/train-status";
import { buildTrack, locate } from "../lib/trip";

const T = Date.parse("2026-11-18T09:21:00Z");
const at = (min: number) => new Date(T + min * 60_000).toISOString().replace(".000Z", "+00:00");
const dep = (line: string, min: number, direction: string, cancelled = false): BvgDeparture => ({
  line: { name: line, product: "suburban" },
  direction,
  plannedWhen: at(min),
  ...(cancelled ? { cancelled: true } : {}),
});

test("station and direction names: the same place however it is written", () => {
  for (const name of ["S Gesundbrunnen", "S Gesundbrunnen Bhf", "S Gesundbrunnen Bhf (Berlin)", "Gesundbrunnen"]) assert.equal(placeKey(name), "gesundbrunnen", name);
  assert.equal(placeKey("S+U Alexanderplatz Bhf (Berlin)"), "alexanderplatz");
  assert.equal(placeKey("S Potsdam Hauptbahnhof"), placeKey("Potsdam Hbf"));
  assert.ok(sameDirection("S Spandau Bhf (Berlin)", "Spandau"));
  assert.ok(sameDirection("Ringbahn S 41 ⟳", "Ringbahn S 41"));
  assert.ok(sameDirection("S Königs Wusterhausen Bhf", "Königs Wusterhausen"));
  assert.equal(sameDirection("Flughafen BER", "S Spandau Bhf (Berlin)"), false);
});

test("our train: same line, planned within 90 s, going our way", () => {
  const board = [
    dep("S85", 0, "S Pankow"),
    dep("S85", 0, "S Grünau (Berlin)", true),
    dep("S8", 0, "S Grünau (Berlin)"),
    dep("S85", 10, "S Grünau (Berlin)"),
  ];
  // Both directions leave at once: only the one going our way counts.
  assert.equal(findOurTrain(board, { line: "S85", plannedMs: T, headsign: "S Grünau" })?.cancelled, true);
  assert.equal(findOurTrain(board, { line: "S85", plannedMs: T, headsign: "Pankow" })?.cancelled, undefined);
  // "S 85" and "s85" are the same line; a minute off is the same train.
  assert.ok(findOurTrain(board, { line: "S 85", plannedMs: T + 60_000, headsign: "Pankow" }));
  // Three minutes off is another train; another line is not ours.
  assert.equal(findOurTrain(board, { line: "S85", plannedMs: T + 3 * 60_000, headsign: "Pankow" }), null);
  assert.equal(findOurTrain(board, { line: "S9", plannedMs: T, headsign: "Pankow" }), null);
});

test("no clear match is no answer: two trains of the line without a direction, or none our way", () => {
  const board = [dep("S85", 0, "S Pankow"), dep("S85", 0, "S Grünau (Berlin)")];
  assert.equal(findOurTrain(board, { line: "S85", plannedMs: T }), null);
  assert.equal(findOurTrain(board, { line: "S85", plannedMs: T, headsign: "Flughafen BER" }), null);
  assert.ok(findOurTrain([dep("S85", 0, "S Pankow")], { line: "S85", plannedMs: T }));
  // Damaged entries are skipped.
  assert.equal(findOurTrain([{ line: null, plannedWhen: at(0) }, { plannedWhen: "soon" }], { line: "S85", plannedMs: T }), null);
});

test("the BVG stop: one serving our kind of train, by name, else the nearest", () => {
  const stops: BvgStop[] = [
    { type: "stop", id: "tram", name: "S Gesundbrunnen Bhf (Berlin) [Tram]", distance: 40, products: { tram: true } },
    { type: "stop", id: "far", name: "S Gesundbrunnen Bhf (Berlin)", distance: 200, products: { suburban: true, regional: true } },
    { type: "stop", id: "near", name: "Other Str. (Berlin)", distance: 90, products: { suburban: true } },
  ];
  assert.equal(pickStop(stops, "S Gesundbrunnen", "suburban"), "far");
  assert.equal(pickStop(stops, "Somewhere else", "suburban"), "near");
  assert.equal(pickStop(stops, "S Gesundbrunnen", "subway"), null);
  assert.equal(bvgProduct("SUBURBAN"), "suburban");
  assert.equal(bvgProduct("REGIONAL_FAST_RAIL"), "regional");
  assert.equal(bvgProduct("HIGHSPEED_RAIL"), null);
});

// ---- When to ask: a made-up ride going east, about 68 m per 0.001° of longitude.
const LAT = 52.5;
const pt = (lon: number): LonLat => [lon, LAT];
const iso = (min: number) => new Date(T + min * 60_000).toISOString();
function leg(mode: Leg["mode"], a: number, b: number, s: number, e: number, line?: string): Leg {
  return {
    mode,
    ...(line ? { lineName: line, transitMode: "SUBURBAN", headsign: "S Grünau" } : {}),
    from: { name: `S Place ${a}`, lat: LAT, lon: a },
    to: { name: `S Place ${b}`, lat: LAT, lon: b },
    startTime: iso(s),
    endTime: iso(e),
    durationSec: (e - s) * 60,
    geometry: [pt(a), pt(b)],
    realTime: false,
  };
}
// Bike 1.4 km, S85, change to S9 after a short push, bike to the end.
const legs = [
  leg("BIKE", 13.0, 13.02, -6, 0),
  leg("TRANSIT", 13.02, 13.06, 1, 8, "S85"),
  leg("WALK", 13.06, 13.0605, 8, 10),
  leg("TRANSIT", 13.0605, 13.1, 12, 20, "S9"),
  leg("BIKE", 13.1, 13.11, 20, 25),
];
const itinerary: Itinerary = { startTime: iso(-6), endTime: iso(25), durationSec: 1860, transfers: 1, legs };
const track = buildTrack(itinerary);

test("ask about a train once the rider is within 500 m of its station, not before", () => {
  const asked = new Set<string>();
  assert.equal(trainCheckDue(track, locate(track, pt(13.005), 0), T - 4 * 60_000, asked), null); // 1 km away
  const due = trainCheckDue(track, locate(track, pt(13.014), 0), T - 2 * 60_000, asked); // about 400 m away
  assert.equal(due?.lineName, "S85");
});

test("each train is asked about once, the change of trains included", () => {
  const asked = new Set<string>();
  const near = locate(track, pt(13.016), 0);
  const first = trainCheckDue(track, near, T - 60_000, asked)!;
  asked.add(trainKey(first));
  // The same place again, and standing on the platform: no second question.
  assert.equal(trainCheckDue(track, near, T - 30_000, asked), null);
  assert.equal(trainCheckDue(track, locate(track, pt(13.0202), 1, 0), T, asked), null);
  // At the change of trains, pushing the bike to the next platform: the S9 is asked about.
  const second = trainCheckDue(track, locate(track, pt(13.0602), 2), T + 9 * 60_000, asked);
  assert.equal(second?.lineName, "S9");
});

test("never for a train long gone, one already known cancelled, or a mode the BVG doesn't cover", () => {
  const asked = new Set<string>();
  const near = locate(track, pt(13.016), 0);
  assert.equal(trainCheckDue(track, near, T + 4 * 60_000, asked), null);
  const cancelled = buildTrack({ ...itinerary, legs: legs.map((l, i) => (i === 1 ? { ...l, cancelled: true } : l)) });
  assert.equal(trainCheckDue(cancelled, locate(cancelled, pt(13.016), 0), T - 60_000, asked), null);
  const highSpeed = buildTrack({ ...itinerary, legs: legs.map((l, i) => (i === 1 ? { ...l, transitMode: "HIGHSPEED_RAIL" } : l)) });
  assert.equal(trainCheckDue(highSpeed, locate(highSpeed, pt(13.016), 0), T - 60_000, asked), null);
  // Already moving on the train: too late to matter.
  assert.equal(trainCheckDue(track, locate(track, pt(13.04), 1, 12), T + 3 * 60_000, asked), null);
});
