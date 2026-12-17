// A way round the cobblestones: reading BRouter's answer, picking the leg, building the option.
// Made-up routes and answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BikeRoute, Itinerary, Leg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { extraText, insertAfter, legToAvoid, readBrouter, withFewerCobbles } from "../lib/fewer-cobbles";
import { stepText } from "../lib/trip";

const LAT = 52.5;
const at = (dLon: number, dLat: number): LonLat => [13.4 + dLon, LAT + dLat];
// East 340 m, then a right-angle turn north for 330 m.
const L_SHAPE: LonLat[] = [at(0, 0), at(0.0025, 0), at(0.005, 0), at(0.005, 0.0015), at(0.005, 0.003)];

const answer = (rows: [number, string][], voicehints: unknown[] = [[2, 2, 0, 330, -90]]) => ({
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      properties: {
        "track-length": "670",
        messages: [["Longitude", "Latitude", "Elevation", "Distance", "WayTags"], ...rows.map(([d, tags]) => ["0", "0", "0", String(d), tags])],
        voicehints,
      },
      geometry: { type: "LineString", coordinates: L_SHAPE.map(([lon, lat]) => [lon, lat, 40]) },
    },
  ],
});

test("BRouter's answer: the line, its length, the cobbled metres and the turns", () => {
  const route = readBrouter(
    answer([
      [200, "highway=residential surface=asphalt"],
      [120, "highway=residential surface=sett"],
      // A bike track along the setts, a footway and BRouter's unknown values don't count.
      [100, "highway=tertiary surface=sett cycleway:right=track"],
      [30, "highway=footway surface=sett bicycle=no"],
      [80, "highway=residential surface=cobblestone cycleway=no"],
      [140, "highway=residential"],
    ]),
  )!;
  assert.equal(route.lengthM, 670);
  assert.equal(route.cobblestonesM, 200);
  assert.equal(route.geometry.length, 5);
  // Off at the start, then left onto the street north, about halfway.
  assert.deepEqual(
    route.steps.map((s) => s.direction),
    ["DEPART", "LEFT"],
  );
  assert.ok(Math.abs(route.steps[0].distanceM - 338) <= 2 && Math.abs(route.steps[1].distanceM - 334) <= 2);
  // BRouter names no streets: the trip says only which way.
  assert.deepEqual(stepText(route.steps[1]), { arrow: "←", text: "Turn left" });
  assert.equal(stepText(route.steps[0]).text, "Head off");
  // Not BRouter's shape: no route.
  assert.equal(readBrouter(null), null);
  assert.equal(readBrouter({ features: [] }), null);
  assert.equal(readBrouter({ features: [{ geometry: { coordinates: [[13.4, 52.5]] }, properties: { "track-length": "1" } }] }), null);
});

const T = Date.parse("2026-11-19T08:00:00Z");
const iso = (min: number) => new Date(T + min * 60_000).toISOString();
const leg = (mode: Leg["mode"], start: number, end: number, extra: Partial<Leg> = {}): Leg => ({
  mode,
  from: { name: "A", lat: LAT, lon: 13.4 },
  to: { name: "B", lat: LAT + 0.004, lon: 13.405 },
  startTime: iso(start),
  endTime: iso(end),
  durationSec: (end - start) * 60,
  geometry: [at(0, 0), at(0.005, 0.003)],
  realTime: false,
  ...(mode === "TRANSIT" ? { lineName: "S1", transitMode: "SUBURBAN" } : {}),
  ...extra,
});
const itinerary = (legs: Leg[]): Itinerary => ({
  startTime: legs[0].startTime,
  endTime: legs.at(-1)!.endTime,
  durationSec: (Date.parse(legs.at(-1)!.endTime) - Date.parse(legs[0].startTime)) / 1000,
  transfers: 0,
  legs,
});
// 1,550 m at 3.69 m/s: 420 s, 7 min.
const ROUND: BikeRoute = { geometry: L_SHAPE, lengthM: 1550, cobblestonesM: 20, steps: [] };

test("the leg to avoid: the earliest option with a leg of 300 m of cobblestones or more, its most cobbled leg", () => {
  const early = itinerary([leg("BIKE", 0, 5, { cobblestonesM: 250 }), leg("TRANSIT", 6, 15), leg("BIKE", 15, 20, { cobblestonesM: 290 })]);
  const later = itinerary([leg("BIKE", 0, 4, { cobblestonesM: 400 }), leg("TRANSIT", 5, 16), leg("BIKE", 16, 22, { cobblestonesM: 900 })]);
  assert.deepEqual(legToAvoid([later, early]), { index: 0, legIndex: 2 });
  assert.equal(legToAvoid([early]), null);
});

test("bike only: the ride round them arrives later, by the extra minutes", () => {
  const ride = itinerary([leg("BIKE", 0, 6, { cobblestonesM: 830 })]);
  const option = withFewerCobbles(ride, 0, ROUND, T)!;
  assert.equal(option.legs[0].durationSec, 420);
  assert.equal(option.startTime, ride.startTime);
  assert.equal(option.endTime, iso(7));
  assert.deepEqual(option.fewerCobbles, { extraSec: 60 });
  assert.equal(option.legs[0].cobblestonesM, 20);
  assert.equal(option.legs[0].distanceM, 1550);
  // Joined to the leg's own end, which BRouter's line doesn't reach.
  assert.deepEqual(option.legs[0].geometry.at(-1), [13.405, LAT + 0.004]);
  assert.equal(option.legs[0].geometry.length, L_SHAPE.length + 1);
  assert.equal(extraText(option.fewerCobbles!.extraSec), "+1 min");
});

test("not worth it: not half the cobblestones, not 300 m fewer, or too slow", () => {
  const ride = itinerary([leg("BIKE", 0, 6, { cobblestonesM: 830 })]);
  assert.equal(withFewerCobbles(ride, 0, { ...ROUND, cobblestonesM: 500 }, T), null);
  // 310 m less 20 m is 290 m fewer: under 300.
  assert.equal(withFewerCobbles(itinerary([leg("BIKE", 0, 6, { cobblestonesM: 310 })]), 0, ROUND, T), null);
  // 12 minutes of riding for a 6-minute leg: over 5 minutes more.
  assert.equal(withFewerCobbles(ride, 0, { ...ROUND, lengthM: 2660 }, T), null);
  // A long leg may take a quarter longer: 40 min → 48 min is fine.
  const long = itinerary([leg("BIKE", 0, 40, { cobblestonesM: 2000 })]);
  assert.ok(withFewerCobbles(long, 0, { ...ROUND, lengthM: Math.round(48 * 60 * 3.69) }, T));
});

test("before a train: the same train with the same margin, leaving earlier, never before now", () => {
  const trip = itinerary([leg("BIKE", 2, 8, { cobblestonesM: 830 }), leg("TRANSIT", 10, 20)]);
  const option = withFewerCobbles(trip, 0, ROUND, T)!;
  assert.equal(option.legs[0].endTime, iso(8));
  assert.equal(option.startTime, iso(1));
  assert.equal(option.legs[1], trip.legs[1]);
  assert.deepEqual(option.fewerCobbles, { extraSec: 60 });
  // Asked at 08:02, leaving at 08:01 is too late for that train: no option.
  assert.equal(withFewerCobbles(trip, 0, ROUND, T + 2 * 60_000), null);
  // Between two trains, it can't start before the first one arrives: 7 minutes don't fit in 6.
  const between = itinerary([leg("TRANSIT", 0, 9), leg("BIKE", 9, 15, { cobblestonesM: 830 }), leg("TRANSIT", 18, 30)]);
  assert.equal(withFewerCobbles(between, 1, ROUND, T), null);
  // 1,300 m take 352 s: it fits, from 08:09:08 UTC.
  assert.equal(withFewerCobbles(between, 1, { ...ROUND, lengthM: 1300 }, T)?.legs[1].startTime, "2026-11-19T08:09:08.000Z");
});

test("after a train: the ride round them arrives later", () => {
  const trip = itinerary([leg("BIKE", 0, 4), leg("TRANSIT", 5, 15), leg("BIKE", 15, 21, { cobblestonesM: 830 })]);
  const option = withFewerCobbles(trip, 2, ROUND, T)!;
  assert.equal(option.legs[2].startTime, iso(15));
  assert.equal(option.endTime, iso(22));
  assert.equal(option.legs[0], trip.legs[0]);
  assert.deepEqual(insertAfter([trip, trip], 0, option)[1], option);
  assert.equal(extraText(0), "same time");
});

test("the way round Fastest is not Fastest too: a profile's label stays on its own card", () => {
  const fastest: Itinerary = {
    ...itinerary([leg("BIKE", 0, 6, { cobblestonesM: 830 })]),
    profiles: ["fastest"],
  };
  const least: Itinerary = {
    ...fastest,
    profiles: ["least"],
    vsFastest: { cyclingSec: -300, laterSec: 600, transfers: 1, arriveBy: false },
  };
  for (const source of [fastest, least]) {
    const option = withFewerCobbles(source, 0, ROUND, T)!;
    assert.ok(option.fewerCobbles);
    assert.equal("profiles" in option, false);
    assert.equal("vsFastest" in option, false);
  }
  assert.deepEqual(fastest.profiles, ["fastest"]);
});

// A′ (roadmap, 2026-12-17): no way round the cobblestones when another option listed already rides
// under 300 m of them and arrives at most 5 min after the one it would be for.
const cobbled = (endMin: number, cobbles: number, extra: Partial<Leg> = {}) =>
  itinerary([leg("BIKE", 0, 6, { cobblestonesM: cobbles, ...extra }), leg("TRANSIT", 7, endMin - 1), leg("BIKE", endMin - 1, endMin)]);
const smooth = (endMin: number, cobbles = 120) => itinerary([leg("BIKE", 0, 8, { cobblestonesM: cobbles }), leg("TRANSIT", 9, endMin)]);

test("A′: a listed option under 300 m of cobblestones, arriving within 5 min, means no way round", () => {
  assert.equal(legToAvoid([cobbled(20, 600), smooth(25)]), null);
  // 6 min later: the way round is asked for.
  assert.deepEqual(legToAvoid([cobbled(20, 600), smooth(26)]), { index: 0, legIndex: 0 });
  // Arriving sooner counts too; 300 m or more doesn't.
  assert.equal(legToAvoid([cobbled(20, 600), smooth(15)]), null);
  assert.deepEqual(legToAvoid([cobbled(20, 600), smooth(22, 300)]), { index: 0, legIndex: 0 });
});

test("A′: a cancelled option doesn't count as one to ride instead", () => {
  const cancelled = smooth(22);
  cancelled.legs[1] = { ...cancelled.legs[1], cancelled: true };
  assert.deepEqual(legToAvoid([cobbled(20, 600), cancelled]), { index: 0, legIndex: 0 });
});

test("A′: Bike only always asks", () => {
  const ride = itinerary([leg("BIKE", 0, 25, { cobblestonesM: 900 })]);
  const other = itinerary([leg("BIKE", 0, 26, { cobblestonesM: 100 })]);
  assert.deepEqual(legToAvoid([ride, other], { bikeOnly: true }), { index: 0, legIndex: 0 });
  assert.deepEqual(legToAvoid([ride], { bikeOnly: true }), { index: 0, legIndex: 0 });
});

test("A′: rough ways keep their own trigger", () => {
  const both = itinerary([leg("BIKE", 0, 6, { cobblestonesM: 600 }), leg("TRANSIT", 7, 18), leg("BIKE", 18, 20, { roughM: 80 })]);
  assert.deepEqual(legToAvoid([both, smooth(22)]), { index: 0, legIndex: 2 });
});

test("A′, documented: a way round with fewer cobbles at the same time is given up for a listed option", () => {
  // From the measurement: the option arriving 11 s sooner with a 597 m cobbled leg; a listed one
  // with 226 m of cobblestones in all. Its way round would have had none, for twice the riding.
  const asked = itinerary([leg("BIKE", 0, 25, { cobblestonesM: 597, distanceM: 6172 }), leg("TRANSIT", 26, 29.8)]);
  const listed = itinerary([leg("BIKE", 0, 10, { cobblestonesM: 226 }), leg("TRANSIT", 11, 30)]);
  assert.equal(legToAvoid([asked, listed]), null);
});
