// Where to board (v0.5.4): the platform's long axis from its OpenStreetMap outline, the elevator's
// place along it, the axis turned by the train's arriving direction, thirds, and nothing whenever
// any of it is unclear. Public stations: platforms and elevators from our data (elevators.json), the
// trains' last metres from real Transitous lines of 2026-11-30; the routes around them are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Itinerary, Leg, LegPlace } from "../lib/contract";
import { arrivalDirection, boardAtFor, placeOnPlatform, platformAxis, withBoardingPositions } from "../lib/boarding";
import type { ElevatorStates } from "../lib/elevator-status";
import { platformOf, type ElevatorData } from "../lib/elevators";
import type { LonLat } from "../lib/geo";
import { boardAtText } from "../lib/platform";

const osm = JSON.parse(readFileSync(new URL("../lib/server/data/elevators.json", import.meta.url), "utf8")) as ElevatorData;
const platformAt = (name: string, tracks: string) =>
  osm.platforms.findIndex((p) => p[1] === tracks && p[4].some((e) => osm.elevators[e][6]?.includes(name)));
const elevatorAt = (lon: number, lat: number) => osm.elevators.findIndex((row) => row[0] === lon && row[1] === lat);
const point = (e: number): LonLat => [osm.elevators[e][0], osm.elevators[e][1]];

// The last metres of real S-Bahn lines into the station (Transitous, 2026-11-30).
const S2_SOUTH: LonLat[] = [[13.367662, 52.480606], [13.367291, 52.479958], [13.366538, 52.478573], [13.366187, 52.477978], [13.365305, 52.47659], [13.365029, 52.476143]];
const S2_NORTH: LonLat[] = [[13.364202, 52.47438], [13.364557, 52.475246], [13.364665, 52.475502], [13.36483, 52.47582], [13.365282, 52.476147]];
const S3_WEST: LonLat[] = [[13.41238, 52.520863], [13.412236, 52.52097], [13.412151, 52.521053], [13.411992, 52.52117], [13.411357, 52.521587]];
const S5_EAST: LonLat[] = [[13.410291, 52.522106], [13.410411, 52.522034], [13.410829, 52.52177], [13.411239, 52.52151], [13.41125, 52.521503]];
const S41_SOUTH: LonLat[] = [[13.452917, 52.5313], [13.453926, 52.53041], [13.454113, 52.530247], [13.454321, 52.530045], [13.45484, 52.529316]];

const T = Date.parse("2026-12-07T09:00:00Z");
const iso = (min: number) => new Date(T + min * 60_000).toISOString();
const place = (name: string, [lon, lat]: LonLat, track?: string): LegPlace => ({ name, lat, lon, ...(track ? { track } : {}) });
const train = (to: LegPlace, geometry: LonLat[], transitMode = "SUBURBAN", line = "S2"): Leg => ({
  mode: "TRANSIT",
  transitMode,
  lineName: line,
  from: place("Somewhere", geometry[0]),
  to,
  startTime: iso(0),
  endTime: iso(10),
  durationSec: 600,
  geometry,
  realTime: false,
});
const ride = (from: LegPlace, elevator?: LonLat): Leg => ({
  mode: "BIKE",
  from,
  to: place("Musterstraße 1", [from.lon + 0.01, from.lat]),
  startTime: iso(10),
  endTime: iso(20),
  durationSec: 600,
  geometry: [[from.lon, from.lat], [from.lon + 0.01, from.lat]],
  realTime: false,
  ...(elevator ? { elevator: { lat: elevator[1], lon: elevator[0] } } : {}),
});
const route = (legs: Leg[]): Itinerary => ({ startTime: iso(0), endTime: iso(20), durationSec: 1200, transfers: 0, legs });

test("the axis: Südkreuz's S-Bahn platform runs north–south, 151 m; Ostkreuz's ring outline has no clear one", () => {
  const axis = platformAxis(osm.platforms[platformAt("Südkreuz", "1;2")][3])!;
  assert.ok(Math.abs(axis.lengthM - 151) < 2, `${axis.lengthM}`);
  assert.ok(Math.abs(Math.abs(axis.dir[1]) - 0.94) < 0.02, "mostly north–south");
  assert.ok(axis.widthM < 20);
  // 14 pieces, about 155 m by 70 m: not clearly long and thin.
  assert.equal(platformAxis(osm.platforms[platformAt("Ostkreuz", "11;12")][3]), null);
  // A square, and a platform too short to tell.
  const square: LonLat[] = [[13.1, 52.5], [13.1015, 52.5], [13.1015, 52.5009], [13.1, 52.5009], [13.1, 52.5]];
  assert.equal(platformAxis([square]), null);
  assert.equal(platformAxis([[[13.1, 52.5], [13.1006, 52.5]]]), null, "40 m");
  assert.equal(platformAxis([]), null);
});

test("the train's direction: from its last metres; too little line, none", () => {
  const [east, north] = arrivalDirection(S2_SOUTH)!;
  assert.ok(north < -0.9 && east < 0, "south, a little west");
  assert.ok(arrivalDirection(S2_NORTH)![1] > 0.9);
  assert.equal(arrivalDirection([[13.1, 52.5], [13.1001, 52.5]]), null, "7 m");
  assert.equal(arrivalDirection([[13.1, 52.5]]), null);
});

test("Südkreuz: the elevator by the south end is at the front going south, at the back going north", () => {
  const p = platformAt("Südkreuz", "1;2");
  const lift = point(elevatorAt(13.364631, 52.475667));
  const south = boardAtFor(osm, p, train(place("S Südkreuz", [13.365029, 52.476143], "1"), S2_SOUTH), lift);
  const north = boardAtFor(osm, p, train(place("S Südkreuz", [13.365282, 52.476147], "2"), S2_NORTH), lift);
  assert.deepEqual(south, { at: "front", fraction: 0.89 });
  assert.deepEqual(north, { at: "back", fraction: 0.11 });
  // Alexanderplatz, the elevator to Dircksenstraße at the east end: back going west, front going east.
  const alex = platformAt("Alexanderplatz", "3;4");
  const dircksen = point(elevatorAt(13.412127, 52.521016));
  assert.equal(boardAtFor(osm, alex, train(place("S+U Alexanderplatz", [13.411357, 52.521587]), S3_WEST, "SUBURBAN", "S3"), dircksen)?.at, "back");
  assert.equal(boardAtFor(osm, alex, train(place("S+U Alexanderplatz", [13.41125, 52.521503]), S5_EAST, "SUBURBAN", "S5"), dircksen)?.at, "front");
  // Landsberger Allee: the one elevator stands 36 m beyond the north end, by the bridge: the back, going south.
  const landsberger = platformAt("Landsberger Allee", "1;2");
  assert.deepEqual(boardAtFor(osm, landsberger, train(place("S Landsberger Allee", [13.45484, 52.529316], "1"), S41_SOUTH, "SUBURBAN", "S41"), point(elevatorAt(13.453432, 52.530246))), { at: "back", fraction: 0 });
});

test("thirds, and nothing when unclear: a train across the platform, an elevator off it, a regional train", () => {
  // A made-up platform 150 m east–west, a train arriving eastwards.
  const line: LonLat[] = [[13.1, 52.5], [13.1022, 52.5]];
  const axis = platformAxis([line])!;
  const east: [number, number] = [1, 0];
  const along = (f: number): LonLat => [13.1 + 0.0022 * f, 52.50002];
  assert.deepEqual([0.1, 0.32, 0.34, 0.5, 0.66, 0.68, 0.95].map((f) => placeOnPlatform(axis, east, along(f), 2)?.at), [
    "back", "back", "middle", "middle", "middle", "front", "front",
  ]);
  assert.equal(placeOnPlatform(axis, [-1, 0], along(0.1), 2)?.at, "front", "arriving westwards");
  assert.equal(placeOnPlatform(axis, [0.5, 0.866], along(0.1), 2), null, "60° across it");
  assert.equal(placeOnPlatform(axis, east, along(0.5), 41), null, "41 m from the platform");
  assert.equal(placeOnPlatform(axis, east, [13.1022 + 0.0004, 52.5], 27)?.at, "front", "27 m beyond its end: that end");
  // Regional trains stop anywhere along long platforms: nothing.
  const p = platformAt("Südkreuz", "1;2");
  const lift = point(elevatorAt(13.364631, 52.475667));
  assert.equal(boardAtFor(osm, p, train(place("S Südkreuz", [13.365029, 52.476143]), S2_SOUTH, "REGIONAL_RAIL", "RE3"), lift), null);
  assert.equal(boardAtFor(osm, p, train(place("S Südkreuz", [13.365029, 52.476143]), S2_SOUTH, "TRAM", "M4"), lift), null);
});

test("a route: the ride's elevator on the platform decides; off it, the platform's own when they agree; the same platform, nothing", () => {
  const sued = place("S Südkreuz Bhf (Berlin)", [13.365029, 52.476143], "1");
  const lift: LonLat = [13.364631, 52.475667];
  const it = withBoardingPositions(route([train(sued, S2_SOUTH), ride(sued, lift)]), osm);
  assert.equal(it.legs[0].boardAt, "front");
  assert.equal(boardAtText("front"), "Board at the front");
  assert.equal(boardAtText("middle"), "Board in the middle");
  // No elevator on the ride, nothing after the train, a regional train: nothing.
  assert.equal(withBoardingPositions(route([train(sued, S2_SOUTH), ride(sued)]), osm).legs[0].boardAt, undefined);
  assert.equal(withBoardingPositions(route([train(sued, S2_SOUTH)]), osm).legs[0].boardAt, undefined);
  // Ostkreuz, Stadtbahn platform 3/4: the ride's elevator is off the platform (through the hall), and
  // the platform's own two give middle and front: nothing.
  const ostkreuz = place("S Ostkreuz Bhf (Berlin)", [13.46871, 52.50328]);
  const s75: LonLat[] = [[13.45072, 52.50623], [13.462957, 52.504086], [13.46871, 52.50328]];
  assert.equal(platformOf(osm, ostkreuz, "SUBURBAN"), platformAt("Ostkreuz", "3;4"));
  assert.equal(withBoardingPositions(route([train(ostkreuz, s75, "SUBURBAN", "S75"), ride(ostkreuz, [13.469576, 52.503665])]), osm).legs[0].boardAt, undefined);
  // A change of trains across the same platform at Südkreuz: nothing; to the Ring above: the platform's own.
  const onward = (to: LegPlace, from: LegPlace): Leg => ({ ...train(to, [[from.lon, from.lat], [to.lon, to.lat]], "SUBURBAN", "S25"), from, startTime: iso(12), endTime: iso(20) });
  const across = withBoardingPositions(route([train(sued, S2_SOUTH), onward(place("S Priesterweg", [13.3563, 52.4597]), { ...sued, track: "2" })]), osm);
  assert.equal(across.legs[0].boardAt, undefined);
});

test("a change of trains uses the platform's own elevators that work: one out of service leaves the other", () => {
  // Südkreuz S2 platform: its own elevators at 0.89 (front, going south) and in the middle.
  const sued = place("S Südkreuz Bhf (Berlin)", [13.365029, 52.476143], "1");
  const ring = place("S Südkreuz Bhf (Berlin)", [13.3655, 52.4752]);
  const onward: Leg = { ...train(place("S Schöneberg", [13.352, 52.4706]), [[ring.lon, ring.lat], [13.352, 52.4706]], "SUBURBAN", "S42"), from: ring };
  const both = withBoardingPositions(route([train(sued, S2_SOUTH), onward]), osm);
  assert.equal(both.legs[0].boardAt, undefined, "front and middle disagree");
  const middle = elevatorAt(13.365173, 52.476144);
  const out: ElevatorStates = new Map([[middle, { state: "INACTIVE", equipment: 1, distanceM: 0 }]]);
  assert.equal(withBoardingPositions(route([train(sued, S2_SOUTH), onward]), osm, out).legs[0].boardAt, "front");
});


test("arrival direction clips long segments to the last 120 metres, including a loop", () => {
  const at = (east: number, north: number): LonLat => [13.1 + east / (111_320 * Math.cos(52.5 * Math.PI / 180)), 52.5 + north / 110_540];
  // The train approaches eastwards, then turns north for the last 100 m.
  // A sparse 1 km segment must not overwhelm that final approach.
  const sparse = [at(-1000, -100), at(0, -100), at(0, 0)];
  const dense = [at(-1000, -100), at(-40, -100), at(0, -100), at(0, 0)];
  const heading = arrivalDirection(sparse)!;
  const sampled = arrivalDirection(dense)!;
  assert.ok(heading[1] > 0.97);
  assert.ok(Math.abs(heading[0] - sampled[0]) < 0.001);
  const loop = [at(0, 0), at(-1000, 0), ...sparse];
  assert.deepEqual(arrivalDirection(loop), heading, "the start of a loop cannot determine its arrival direction");
});


test("an out-of-service exit elevator never decides where to board", () => {
  const sued = place("S Südkreuz", [13.365029, 52.476143], "1");
  const front = elevatorAt(13.364631, 52.475667);
  const middle = elevatorAt(13.365173, 52.476144);
  const itinerary = route([train(sued, S2_SOUTH), ride(sued, point(front))]);
  const out: ElevatorStates = new Map([[front, { state: "INACTIVE", equipment: 1, distanceM: 0 }]]);
  assert.equal(withBoardingPositions(itinerary, osm, out).legs[0].boardAt, "middle", "the remaining working elevator decides");
  const allOut = new Map(out).set(middle, { state: "INACTIVE" as const, equipment: 2, distanceM: 0 });
  assert.equal(withBoardingPositions(itinerary, osm, allOut).legs[0].boardAt, undefined);
});
