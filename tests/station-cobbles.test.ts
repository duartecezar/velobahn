// A long way round a station, and cobblestones on a route. Made-up shapes and ways.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cobbledMetres, cobblesText, fewerCobblesIndex, idsFromGaps, itineraryCobblesM } from "../lib/cobblestones";
import type { Itinerary, Leg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { detourText, longWayRound, stationDetours } from "../lib/station-detour";

// About 68 m per 0.001° of longitude and 111 m per 0.001° of latitude at 52.5° N.
const LAT = 52.5;
const at = (dLon: number, dLat: number): LonLat => [13.4 + dLon, LAT + dLat];

// Leaving the station east, round a block and back to a street 150 m north of it: about
// 1.25 km ridden for 150 m as the crow flies (the case in osr#164).
const ROUND_THE_BLOCK: LonLat[] = [at(0, 0), at(0.005, 0), at(0.005, 0.0035), at(0, 0.0035), at(-0.0005, 0.0014), at(-0.003, 0.0014)];
// A street straight out of the station, then one turn.
const STRAIGHT: LonLat[] = [at(0, 0), at(0.004, 0), at(0.008, 0), at(0.008, 0.004), at(0.008, 0.008)];
// A bend that comes back a little: 200 m out and 150 m back is no long way round.
const SMALL_BEND: LonLat[] = [at(0, 0), at(0.003, 0), at(0.003, 0.0015), at(0.0005, 0.0015), at(0.0005, 0.006)];

test("a long way round: much more ridden than the straight line from the station", () => {
  assert.equal(longWayRound(ROUND_THE_BLOCK), true);
  assert.equal(longWayRound(STRAIGHT), false);
  assert.equal(longWayRound(SMALL_BEND), false);
  assert.equal(longWayRound([at(0, 0), at(0.001, 0)]), false);
});

const leg = (mode: Leg["mode"], geometry: LonLat[]): Leg => ({
  mode,
  from: { name: "A", lat: geometry[0][1], lon: geometry[0][0] },
  to: { name: "B", lat: geometry.at(-1)![1], lon: geometry.at(-1)![0] },
  startTime: "2026-11-18T08:00:00Z",
  endTime: "2026-11-18T08:10:00Z",
  durationSec: 600,
  geometry,
  realTime: false,
  ...(mode === "TRANSIT" ? { lineName: "S1", transitMode: "SUBURBAN" } : {}),
});
const itinerary = (legs: Leg[]): Itinerary => ({ startTime: legs[0].startTime, endTime: legs.at(-1)!.endTime, durationSec: 0, transfers: 0, legs });

test("only next to a train: a bike leg's start after one, its end before one", () => {
  const train = leg("TRANSIT", [at(-0.05, 0), at(0, 0)]);
  const afterTrain = itinerary([train, leg("BIKE", ROUND_THE_BLOCK)]);
  assert.deepEqual([...stationDetours(afterTrain)], [[1, ["start"]]]);
  // The same shape ridden towards the station, before a train.
  const beforeTrain = itinerary([leg("BIKE", [...ROUND_THE_BLOCK].reverse()), leg("TRANSIT", [at(0, 0), at(0.05, 0)])]);
  assert.deepEqual([...stationDetours(beforeTrain)], [[0, ["end"]]]);
  // A whole trip by bike, or a straight ride from the station: nothing to say.
  assert.equal(stationDetours(itinerary([leg("BIKE", ROUND_THE_BLOCK)])).size, 0);
  assert.equal(stationDetours(itinerary([train, leg("BIKE", STRAIGHT)])).size, 0);
  assert.match(detourText("start"), /Pushing your bike through it may be quicker/);
});

test("cobblestones: the metres of steps on cobbled ways, nothing for unknown or bad steps", () => {
  const cobbled = new Set(idsFromGaps([100, 5, 1000]));
  assert.deepEqual([...cobbled], [100, 105, 1105]);
  const steps = [
    { osmWay: 100, distance: 120 },
    { osmWay: 7, distance: 300 },
    { osmWay: "1105", distance: 80.5 },
    { distance: 50 },
    { osmWay: 105, distance: -3 },
    null,
  ];
  assert.equal(cobbledMetres(steps, (id) => cobbled.has(id)), 200.5);
  assert.equal(cobbledMetres("nope", () => true), 0);
});

const option = (endMin: number, cobbles: number): Itinerary => ({
  ...itinerary([{ ...leg("BIKE", STRAIGHT), cobblestonesM: cobbles }]),
  endTime: new Date(Date.parse("2026-11-18T08:00:00Z") + endMin * 60_000).toISOString(),
});

test("fewer cobblestones: an option at most 3 min later with at most half, and 300 m less", () => {
  // The fastest has 1.2 km; one 2 min later has 200 m: that one.
  assert.equal(fewerCobblesIndex([option(20, 1200), option(25, 0), option(22, 200)]), 2);
  // Too late, or not much fewer: none.
  assert.equal(fewerCobblesIndex([option(20, 1200), option(24, 0)]), null);
  assert.equal(fewerCobblesIndex([option(20, 500), option(21, 300)]), null);
  // The fastest has little: nothing to avoid.
  assert.equal(fewerCobblesIndex([option(20, 150), option(21, 0)]), null);
  assert.equal(itineraryCobblesM(option(20, 1200)), 1200);
  assert.equal(cobblesText(1234), "1.2 km");
  assert.equal(cobblesText(330), "350 m");
});
