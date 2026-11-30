// The turn banner (owner, 2026-11-30, Apple Maps style) and the rider's arrow that no longer trembles.
// Made-up streets and tracks.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg, Step } from "../lib/contract";
import { distanceM, type LonLat } from "../lib/geo";
import { glyphOf, maneuverDistance, maneuverOf } from "../lib/maneuver";
import { nextShown, type Shown, type ShownFix } from "../lib/rider-position";
import { buildTrack, locate } from "../lib/trip";

const O: LonLat = [13.45, 52.5];
const m = (x: number, y: number): LonLat => [O[0] + x / (111_320 * Math.cos((O[1] * Math.PI) / 180)), O[1] + y / 110_540];

test("distances: 10 m steps under 100 m, 50 m steps under 1 km, then km", () => {
  assert.deepEqual(
    [8, 44, 96, 120, 149, 380, 980, 1234, 2250].map(maneuverDistance),
    ["10 m", "40 m", "100 m", "100 m", "150 m", "400 m", "1.0 km", "1.2 km", "2.3 km"],
  );
});

test("glyphs: straight, slight, turn, sharp, U-turn, keep, roundabout with its exit", () => {
  assert.deepEqual(glyphOf({ direction: "CONTINUE" }), { kind: "straight" });
  assert.deepEqual(glyphOf({ direction: "SLIGHTLY_LEFT" }), { kind: "turn", angle: -45 });
  assert.deepEqual(glyphOf({ direction: "RIGHT" }), { kind: "turn", angle: 90 });
  assert.deepEqual(glyphOf({ direction: "HARD_RIGHT" }), { kind: "turn", angle: 135 });
  assert.deepEqual(glyphOf({ direction: "UTURN_LEFT" }), { kind: "uturn", side: "left" });
  assert.deepEqual(glyphOf({ direction: "KEEP_RIGHT" }), { kind: "keep", side: "right" });
  assert.deepEqual(glyphOf({ direction: "CIRCLE_COUNTERCLOCKWISE", exit: 3 }), { kind: "roundabout", clockwise: false, exit: 3 });
  assert.deepEqual(glyphOf({ direction: "ELEVATOR" }), { kind: "sign", text: "🛗" });
});

// North 1.5 km on Musterstraße, right onto Beispielweg, 100 m on left onto an unnamed path.
const line = [m(0, 0), m(0, 1500), m(300, 1500), m(300, 1600), m(300, 1700)];
const steps: Step[] = [
  { direction: "DEPART", streetName: "Musterstraße", distanceM: 1500, at: line[0] },
  { direction: "RIGHT", streetName: "Beispielweg", distanceM: 300, at: line[1] },
  { direction: "LEFT", streetName: "", distanceM: 200, at: line[2] },
];
const ride: Leg = {
  mode: "BIKE",
  from: { name: "Office", lat: line[0][1], lon: line[0][0] },
  to: { name: "Musterstraße 1", lat: line[4][1], lon: line[4][0] },
  startTime: "2026-12-07T09:00:00Z",
  endTime: "2026-12-07T09:09:00Z",
  durationSec: 540,
  geometry: line,
  steps,
  realTime: false,
};
const track = buildTrack({ startTime: ride.startTime, endTime: ride.endTime, durationSec: 540, transfers: 0, legs: [ride] } as Itinerary);
const at = (p: LonLat) => maneuverOf(track, locate(track, p, 0))!;

test("far from the turn: straight on along the street being ridden; within 1 km, the turn and the street to take", () => {
  const far = at(m(0, 200));
  assert.deepEqual(far.glyph, { kind: "straight" });
  assert.equal(far.distance, "1.3 km");
  assert.equal(far.text, "Continue on Musterstraße");
  const near = at(m(0, 1350));
  assert.deepEqual(near.glyph, { kind: "turn", angle: 90 });
  assert.equal(near.distance, "150 m");
  assert.equal(near.text, "Beispielweg", "the street name; the glyph says which way");
  assert.equal(near.label, "Turn right onto Beispielweg, in 150 m");
  assert.equal(at(m(0, 1492)).distance, "Now");
});

test("without a street name, the action in words; and Then when the next turn follows within 150 m", () => {
  const short = buildTrack({
    startTime: ride.startTime,
    endTime: ride.endTime,
    durationSec: 540,
    transfers: 0,
    legs: [{ ...ride, geometry: [m(0, 0), m(0, 500), m(120, 500), m(120, 800)], steps: [steps[0], { ...steps[1], at: m(0, 500) }, { ...steps[2], at: m(120, 500) }] }],
  } as Itinerary);
  const first = maneuverOf(short, locate(short, m(0, 300), 0))!;
  assert.equal(first.text, "Beispielweg");
  assert.deepEqual(first.then, { glyph: { kind: "turn", angle: -90 }, label: "Then Turn left onto the path" });
  const second = maneuverOf(short, locate(short, m(60, 500), 0))!;
  assert.equal(second.text, "Turn left onto the path");
  assert.equal(second.then, undefined);
  // Far apart, no Then.
  assert.equal(at(m(0, 1350)).then, undefined);
});

/** A seeded random number, so the noisy track is the same each run. */
function noise(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 2 - 1;
}

test("replayed noisy track 22–28 m from the route: the arrow no longer jumps between the route and GPS", () => {
  const rand = noise(7);
  // Riding north at 4 m/s, 25 m beside the route line on average, ±3 m of GPS noise, a fix a second.
  let before: Shown | null = null;
  let oldJumps = 0;
  let newJumps = 0;
  let oldLast: LonLat | null = null;
  for (let s = 0; s < 120; s++) {
    const off = 25 + 3 * rand();
    const raw = m(off, 4 * s + rand());
    const onRoute = m(0, 4 * s);
    const fix: ShownFix = { raw, onRoute, offRouteM: off, onTrain: false, accuracyM: 8, speedMps: 4, course: 0, compass: null };
    // Before: on the route within 25 m, else where GPS put it.
    const old = off <= 25 ? onRoute : raw;
    if (oldLast && Math.abs(distanceM(oldLast, old) - 4) > 12) oldJumps++;
    oldLast = old;
    const next = nextShown(before, fix);
    if (before && Math.abs(distanceM(before.position, next.position) - 4) > 12) newJumps++;
    before = next;
  }
  assert.ok(oldJumps > 20, `${oldJumps} jumps sideways before`);
  // Once at most: onto the route the first time it is within 25 m, then held there up to 40 m.
  assert.ok(newJumps <= 1, `${newJumps} jumps after`);
});

test("standing or walking: moves within the fix's accuracy are its error; the heading holds", () => {
  const rand = noise(3);
  let before: Shown | null = null;
  const start = m(0, 0);
  for (let s = 0; s < 60; s++) {
    const raw = m(6 * rand(), 6 * rand());
    before = nextShown(before, { raw, onRoute: start, offRouteM: 40, onTrain: false, accuracyM: 10, speedMps: 0.3, course: 360 * Math.abs(rand()), compass: 90 + 4 * rand() });
  }
  assert.ok(distanceM(before!.position, m(0, 0)) < 10);
  assert.equal(before!.byCourse, false, "the compass at a walk, not the wandering GPS course");
  assert.ok(Math.abs(before!.heading! - 90) < 8);
  // Riding off again: the arrow follows.
  const moved = nextShown(before, { raw: m(0, 60), onRoute: m(0, 60), offRouteM: 0, onTrain: false, accuracyM: 10, speedMps: 5, course: 0, compass: 90 });
  assert.ok(distanceM(moved.position, m(0, 60)) < 25);
  assert.equal(moved.heading, 0);
});

test("missing speed keeps an available GPS heading and lets the arrow move", () => {
  const fix: ShownFix = { raw: m(0, 0), onRoute: m(0, 0), offRouteM: 0, onTrain: false, accuracyM: 80, speedMps: null, course: 90, compass: null };
  const first = nextShown(null, fix);
  assert.equal(first.heading, 90);
  assert.equal(first.byCourse, true);
  const moved = nextShown(first, { ...fix, raw: m(20, 0), onRoute: m(20, 0), course: 180 });
  assert.equal(moved.heading, 180);
  assert.ok(distanceM(first.position, moved.position) > 10);
  const walking = nextShown(moved, { ...fix, speedMps: 1, compass: 45 });
  assert.equal(walking.heading, 45);
  assert.equal(walking.byCourse, false);
});
