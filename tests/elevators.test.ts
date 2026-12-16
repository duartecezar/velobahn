// Bike legs that end and start at the station's street elevator (owner, 2026-11-29): which
// elevator serves the train's platform, cutting or extending the leg's line or asking BRouter for
// the piece, the catch-the-train rule, what stays as it was, and trip mode with the end moved
// 100 m from the stop. Made-up stations, platforms and elevators; one look at the real data at a
// public station.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { BikeRoute, Itinerary, Leg } from "../lib/contract";
import { elevatorText, elevatorWork, endsAtElevator, legViaElevator, viaElevators, withElevatorLeg } from "../lib/elevator-legs";
import { elevatorFor, platformOf, withElevators, type ElevatorData } from "../lib/elevators";
import { cumulativeDistances, distanceM, type LonLat } from "../lib/geo";
import { buildTrack, estimateArrival, locate, movedOffOnTrain, nextCountdown, offRouteAfter, ON_ROUTE, rerouteDue, stepText, tripMoment } from "../lib/trip";

// Going east along one line of latitude, about 68 m per 0.001° of longitude: 10 min by bike to
// the station at 13.03, the S42 at minute 12 to 13.12, then 10 min by bike to 13.15.
const LAT = 52.5;
const at = (lon: number, dLat = 0): LonLat => [lon, LAT + dLat];
const T0 = Date.parse("2026-11-20T09:00:00Z");
const iso = (m: number) => new Date(T0 + m * 60_000).toISOString();
const place = (name: string, lon: number, extra = {}) => ({ name, lat: LAT, lon, ...extra });
const M = 0.001 / 68; // degrees of longitude per metre here
const s42: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S42",
  from: place("S Somewhere", 13.03, { track: "2" }),
  to: place("S Elsewhere", 13.12),
  startTime: iso(12),
  endTime: iso(24),
  durationSec: 720,
  geometry: [at(13.03), at(13.12)],
  realTime: true,
};
const bike = (fromLon: number, toLon: number, startMin: number, endMin: number, extra: Partial<Leg> = {}): Leg => ({
  mode: "BIKE",
  from: place(`Place ${fromLon}`, fromLon),
  to: place(`Place ${toLon}`, toLon),
  startTime: iso(startMin),
  endTime: iso(endMin),
  durationSec: (endMin - startMin) * 60,
  distanceM: Math.round((toLon - fromLon) / M),
  geometry: [at(fromLon), at(toLon)],
  realTime: false,
  steps: [{ direction: "DEPART", streetName: "Beispielweg", distanceM: 0, at: at(fromLon) }],
  ...extra,
});
const route = (legs: Leg[]): Itinerary => ({
  startTime: legs[0].startTime,
  endTime: legs.at(-1)!.endTime,
  durationSec: (Date.parse(legs.at(-1)!.endTime) - Date.parse(legs[0].startTime)) / 1000,
  transfers: 0,
  legs,
});

// Two platforms at S Somewhere: tracks 1/2 along the line, 3/4 20 m south. A street elevator at
// the west end of platform 1/2 (100 m before the stop, 11 m off the line), one at the east end of
// platform 3/4, and one at S Elsewhere 100 m past the stop.
const box = (west: number, east: number, south: number, north: number): LonLat[] => [
  [west, LAT + south],
  [east, LAT + south],
  [east, LAT + north],
  [west, LAT + north],
  [west, LAT + south],
];
const DATA: ElevatorData = {
  elevators: [
    [13.03 - 100 * M, LAT + 0.0001, "0;1", null, "yes", "Musterstraße", "Somewhere"],
    [13.031 + 60 * M, LAT - 0.0002, "0;1", null, "yes", "Probeallee", "Somewhere"],
    [13.12 + 100 * M, LAT + 0.0001, "0;1", null, "yes", null, "Elsewhere"],
  ],
  platforms: [
    ["S", "1;2", 1, [box(13.03 - 110 * M, 13.031 + 50 * M, -0.00004, 0.00008)], [0]],
    ["S", "3;4", 1, [box(13.03 - 110 * M, 13.031 + 50 * M, -0.00025, -0.00013)], [1]],
    ["S", "1;2", 1, [box(13.12 - 110 * M, 13.12 + 110 * M, -0.00004, 0.00008)], [2]],
  ],
};

test("an elevator for the train's platform: by its track, else the platform its stop lies on", () => {
  assert.equal(platformOf(DATA, s42.from, "SUBURBAN"), 0);
  // Track 3 is on the other platform, even with the stop point on the first.
  assert.equal(platformOf(DATA, { ...s42.from, track: "3" }, "SUBURBAN"), 1);
  assert.deepEqual(elevatorFor(DATA, { ...s42.from, track: "3" }, "SUBURBAN", [at(13.0), at(13.03)]), {
    lat: LAT - 0.0002,
    lon: 13.031 + 60 * M,
    platform: "3",
    street: "Probeallee",
  });
  // No track: the platform under the stop; its tracks name it.
  const noTrack = elevatorFor(DATA, { ...s42.from, track: undefined }, "SUBURBAN", [at(13.0), at(13.03)]);
  assert.equal(noTrack?.platform, "1/2");
  assert.equal(noTrack?.street, "Musterstraße");
  // A stop with no platform near it: the elevator nearest the leg's end, without a platform.
  const off = elevatorFor(DATA, place("Odd stop", 13.12 + 60 * M, { lat: LAT + 0.0006 }), "SUBURBAN", []);
  assert.equal(off?.lon, 13.12 + 100 * M);
  assert.equal(off?.platform, undefined);
  // Trams and buses stop at street level; a U-Bahn has no platform here.
  assert.equal(elevatorFor(DATA, s42.from, "TRAM", []), null);
  assert.equal(platformOf(DATA, s42.from, "SUBWAY"), null);
});

test("the route gets the elevators where a bike leg meets a train; trams, a change of trains and stations without any stay as they were", () => {
  const it = route([bike(13.0, 13.03, 0, 10), s42, bike(13.12, 13.15, 24, 34)]);
  const withThem = withElevators(it, DATA);
  assert.equal(withThem.legs[0].elevator?.street, "Musterstraße");
  assert.equal(withThem.legs[2].elevator?.lon, 13.12 + 100 * M);
  assert.equal(elevatorText(withThem.legs[0], true), "Elevator to Platform 2 · Musterstraße");
  assert.equal(elevatorText(withThem.legs[2], false), "Elevator from Platform 1/2");
  // A tram: nothing.
  const tram = route([bike(13.0, 13.03, 0, 10), { ...s42, transitMode: "TRAM", lineName: "M4" }, bike(13.12, 13.15, 24, 34)]);
  assert.equal(withElevators(tram, DATA), tram);
  // A ride between two trains is a change of trains: nothing.
  const change = route([s42, bike(13.12, 13.125, 24, 26), { ...s42, from: place("S Elsewhere", 13.125), startTime: iso(28), endTime: iso(40) }]);
  assert.equal(withElevators(change, DATA).legs[1].elevator, undefined);
  // No elevators in the data: nothing.
  assert.equal(withElevators(it, { elevators: [], platforms: [] }), it);
});

const withLift = withElevators(route([bike(13.0, 13.03, 0, 10), s42, bike(13.12, 13.15, 24, 34)]), DATA);

test("an elevator beside the leg's line: the line is cut there, then the push along the platform, with no call", () => {
  const leg = withLift.legs[0];
  const work = elevatorWork(leg, true)!;
  assert.equal(work.kind, "near");
  const moved = legViaElevator(leg, true, work, null)!;
  const lift: LonLat = [leg.elevator!.lon, leg.elevator!.lat];
  assert.deepEqual(moved.geometry.at(-2), lift);
  assert.deepEqual(moved.geometry.at(-1), at(13.03));
  assert.equal(moved.steps?.at(-1)?.direction, "ELEVATOR");
  assert.equal(stepText(moved.steps!.at(-1)!).text, "Elevator ahead");
  // 100 m less riding, 11 m across to the elevator and 100 m back along the platform: about 12 m more, at 3.69 m/s.
  const more = moved.distanceM! - leg.distanceM!;
  assert.ok(more > 8 && more < 16, `${more} m more`);
  assert.ok(Math.abs(moved.durationSec - leg.durationSec - more / 3.69) <= 1);
  // Leaving S Elsewhere: from the stop along the platform to the elevator, then on.
  const after = withLift.legs[2];
  assert.equal(endsAtElevator(withLift, 2), false);
  const leaving = legViaElevator(after, false, elevatorWork(after, false)!, null)!;
  assert.deepEqual(leaving.geometry[0], at(13.12));
  assert.deepEqual(leaving.geometry[1], [after.elevator!.lon, after.elevator!.lat]);
  assert.deepEqual(leaving.geometry.at(-1), at(13.15));
  assert.deepEqual(leaving.steps?.map((s) => s.direction), ["DEPART", "ELEVATOR"]);
});

test("an elevator away from the line: only the piece to it from BRouter; a piece that doesn't reach it changes nothing", async () => {
  // The elevator of track 3, on the far side of the station.
  const it = withElevators(route([bike(13.0, 13.03, 0, 10), { ...s42, from: { ...s42.from, track: "3" } }, bike(13.12, 13.15, 24, 34)]), DATA);
  const leg = it.legs[0];
  const work = elevatorWork(leg, true)!;
  assert.equal(work.kind, "route");
  assert.ok(work.kind === "route" && distanceM(work.to, [leg.elevator!.lon, leg.elevator!.lat]) < 1);
  const lift: LonLat = [leg.elevator!.lon, leg.elevator!.lat];
  const piece: BikeRoute = { geometry: [at(13.031), at(13.031, -0.0002), lift], lengthM: 90, cobblestonesM: 0, steps: [] };
  const moved = legViaElevator(leg, true, work, piece)!;
  assert.ok(moved.geometry.some((p) => distanceM(p, lift) < 1));
  assert.equal(moved.viaElevator, true);
  const short: BikeRoute = { ...piece, geometry: [at(13.031), at(13.0312, -0.0001)] };
  assert.equal(legViaElevator(leg, true, work, short), null);
  // Through the whole flow: one ask, and a failed ask leaves the route as it was.
  let asks = 0;
  // Allowed to leave up to 10 min earlier than planned, for the way round.
  const done = await viaElevators(it, T0 - 600_000, async () => {
    asks++;
    return piece;
  });
  assert.equal(asks, 1);
  assert.equal(done.legs[0].viaElevator, true);
  // The leg after the train is moved too, with no call (its elevator is beside its line).
  assert.equal(done.legs[2].viaElevator, true);
  const failed = await viaElevators(it, T0 - 600_000, async () => null);
  assert.equal(failed.legs[0], it.legs[0]);
  assert.equal(failed.legs[0].elevator?.platform, "3", "the elevator is still shown");
});

test("the longer leg must still catch the train: the rider leaves earlier, never before they can", () => {
  const leg = withLift.legs[0];
  const moved = legViaElevator(leg, true, elevatorWork(leg, true)!, null)!;
  // Leaving at minute 0 at the earliest: the extra half minute would need leaving before it.
  assert.equal(withElevatorLeg(withLift, 0, moved, T0), null);
  // Asked to leave a minute earlier is fine: the leg starts earlier and still ends when it did.
  const earlier = withElevatorLeg(withLift, 0, moved, T0 - 60_000)!;
  assert.equal(earlier.legs[0].endTime, leg.endTime);
  assert.equal(Date.parse(earlier.legs[0].startTime), Date.parse(leg.endTime) - moved.durationSec * 1000);
  assert.equal(earlier.startTime, earlier.legs[0].startTime);
  // After the train the leg ends later, and so does the trip.
  const after = withLift.legs[2];
  const leaving = legViaElevator(after, false, elevatorWork(after, false)!, null)!;
  const later = withElevatorLeg(withLift, 2, leaving, T0)!;
  assert.equal(later.legs[2].startTime, after.startTime);
  assert.equal(Date.parse(later.endTime) - Date.parse(withLift.endTime), (leaving.durationSec - after.durationSec) * 1000);
});

test("trip mode with the leg ending 100 m before the stop: elevator ahead, waiting on the platform, boarding, and leaving by the elevator without going off the route", async () => {
  const moved = await viaElevators(withLift, T0 - 120_000, async () => null);
  assert.equal(moved.legs[0].viaElevator, true);
  assert.equal(moved.legs[2].viaElevator, true);
  const track = buildTrack(moved);
  const fresh = (speedMps: number) => ({ fresh: true, speedMps });
  // Riding along the street: the elevator ahead, with its distance.
  const riding = locate(track, at(13.02), 0, 4, 8);
  assert.equal(riding.nextStep?.direction, "ELEVATOR");
  const toLift = distanceM(at(13.02), [moved.legs[0].elevator!.lon, moved.legs[0].elevator!.lat]);
  assert.ok(Math.abs(riding.distanceToNextStepM! - toLift) < 15, `${riding.distanceToNextStepM} m to the elevator`);
  assert.equal(tripMoment(track, riding, Date.parse(iso(5)), fresh(4)).kind, "riding");
  assert.equal(nextCountdown(track, riding, Date.parse(iso(5)), fresh(4)).kind, "to-station");
  // Up the elevator and along the platform: waiting for the train within 40 m of the stop.
  let legIndex = 0;
  let before = riding;
  for (const lon of [13.03 - 100 * M, 13.03 - 70 * M, 13.03 - 30 * M, 13.03]) {
    before = locate(track, at(lon, 0.00002), legIndex, 1, 8);
    legIndex = before.legIndex;
  }
  assert.equal(tripMoment(track, before, Date.parse(iso(11)), fresh(0)).kind, "waiting");
  // The train leaves: moving off is seen as before.
  const off = locate(track, at(13.03 + 600 * M), legIndex, 14, 10);
  assert.equal(off.legIndex, 1);
  assert.equal(movedOffOnTrain(track, before, off, 14), true);
  // The arrival: the train's, then the moved leg after it.
  const onTrain = locate(track, at(13.08), 1, 15, 10);
  assert.equal(estimateArrival(track, onTrain, Date.parse(iso(18)), { fresh: false }).atMs, Date.parse(moved.endTime));
  // Off the train at S Elsewhere and along the platform to the elevator 100 m on, slowly, with good fixes: never off the route.
  let offRoute = ON_ROUTE;
  legIndex = 1;
  for (let s = 0; s <= 120; s += 5) {
    const lon = 13.12 + Math.min(100, s) * M;
    const p = locate(track, at(lon, 0.00005), legIndex, 1, 8);
    legIndex = p.legIndex;
    offRoute = offRouteAfter(offRoute, track, p, Date.parse(iso(24)) + s * 1000, { accuracyM: 8, speedMps: 1 });
    assert.equal(offRoute.since, null, `${p.offRouteM} m off at ${s} s, on leg ${p.legIndex}`);
  }
  assert.equal(legIndex, 2);
  assert.equal(rerouteDue(offRoute, { lastAt: 0, inFlight: false, noneLeft: false }, Date.parse(iso(26))), false);
  // Both elevators lie along the way, 11 m off the line: the trip is about that much longer at each end.
  const length = (it: Itinerary) => it.legs.reduce((sum, l) => sum + (cumulativeDistances(l.geometry).at(-1) ?? 0), 0);
  const more = length(moved) - length(withLift);
  assert.ok(more > 15 && more < 40, `${more} m more`);
});

test("the real data at a public station: S Baumschulenweg's track 5 has its elevator at the platform", () => {
  const real = JSON.parse(readFileSync(new URL("../lib/server/data/elevators.json", import.meta.url), "utf8")) as ElevatorData;
  const stop = { name: "S Baumschulenweg", lat: 52.467537, lon: 13.489686, track: "5" };
  const lift = elevatorFor(real, stop, "SUBURBAN", [[13.47, 52.4676], [13.4895, 52.4675]]);
  assert.ok(lift, "an elevator");
  assert.equal(lift.platform, "5");
  assert.ok(distanceM([lift.lon, lift.lat], [stop.lon, stop.lat]) < 60);
});

test("cutting a sparse line keeps turns before the elevator and measures their actual position", () => {
  const turn = { direction: "RIGHT", streetName: "Beispielweg", distanceM: 0, at: at(13.02) };
  const leg = bike(13, 13.03, 0, 10, {
    elevator: { lat: LAT, lon: 13.025 }, steps: [turn],
  });
  const moved = legViaElevator(leg, true, elevatorWork(leg, true)!, null)!;
  assert.deepEqual(moved.steps?.map((s) => s.direction), ["DEPART", "RIGHT", "ELEVATOR"]);
  assert.ok(Math.abs(moved.steps![0].distanceM - distanceM(at(13), turn.at)) < 1);
  assert.ok(Math.abs(moved.steps![1].distanceM - distanceM(turn.at, at(13.025))) < 1);
  const track = buildTrack(route([moved, s42]));
  const p = locate(track, at(13.019), 0, 4, 8);
  assert.equal(p.nextStep?.direction, "RIGHT");
  assert.ok(Math.abs(p.distanceToNextStepM! - distanceM(at(13.019), turn.at)) < 1);
});

test("cutting the start of a sparse line drops turns before the elevator", () => {
  const leg = bike(13.12, 13.15, 24, 34, {
    elevator: { lat: LAT, lon: 13.14 },
    steps: [
      { direction: "LEFT", streetName: "Musterweg", distanceM: 0, at: at(13.139) },
      { direction: "RIGHT", streetName: "Beispielweg", distanceM: 0, at: at(13.145) },
    ],
  });
  const moved = legViaElevator(leg, false, elevatorWork(leg, false)!, null)!;
  assert.deepEqual(moved.steps?.map((s) => s.direction), ["DEPART", "ELEVATOR", "RIGHT"]);
  assert.ok(Math.abs(moved.steps![1].distanceM - distanceM(at(13.14), at(13.145))) < 1);
});

test("leaving by an elevator on the other side of the station: the ride joins the line where the whole ride is shortest, not back at the platform (owner, 2026-12-04)", () => {
  // The line leaves the stop eastwards round the station block (200 m), then goes north 1.2 km. The
  // elevator comes out 100 m north of the stop: the nearest point of the line is the stop itself.
  const N = 0.0009 / 100; // degrees of latitude per metre
  const corner = at(13.12 + 200 * M);
  const line: LonLat[] = [at(13.12), corner, ...Array.from({ length: 12 }, (_, k) => at(13.12 + 200 * M, (k + 1) * 100 * N))];
  const leaving: Leg = {
    ...bike(13.12, 13.12 + 200 * M, 24, 30),
    to: place("Somewhere north", 13.12 + 200 * M),
    geometry: line,
    distanceM: 1400,
    elevator: { lat: LAT + 100 * N, lon: 13.12, platform: "1/2" },
  };
  const work = elevatorWork(leaving, false)!;
  assert.equal(work.kind, "route");
  // Past the corner: no riding back to the platform and round the block.
  assert.ok(work.cutM > 250, `joins ${Math.round(work.cutM)} m along the line`);
  assert.ok(work.kind === "route" && distanceM(work.from, [13.12, LAT + 100 * N]) < 1);
  assert.ok(work.kind === "route" && distanceM(work.to, line[0]) > 250);
  // Arriving the other way round, the same: the ride leaves the line where the whole ride is shortest.
  const reversed = [...line].reverse();
  const arriving: Leg = { ...leaving, from: leaving.to, to: leaving.from, geometry: reversed };
  const there = elevatorWork(arriving, true)!;
  assert.ok(there.kind === "route" && there.cutM < 1400 - 250, `leaves ${Math.round(there.cutM)} m along the line`);
  assert.ok(there.kind === "route" && distanceM(there.to, [13.12, LAT + 100 * N]) < 1);
});
