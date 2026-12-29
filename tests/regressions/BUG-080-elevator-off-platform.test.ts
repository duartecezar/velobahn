// BUG-080 (owner, 2026-12-29, at S Schöneweide): the bike leg went to an "elevator" near
// Schnellerstraße that isn't the station's, and a straight blue line crossed the buildings from it
// to the platform. OpenStreetMap links every elevator in reach to the platforms; one in a building
// 160 m north (its levels 0, 2–5, none the platform's) was the nearest to the ride from the north.
// Now only the elevators on the platform are joined, and a leg is never drawn to one off it with a
// straight push of more than 30 m. Real data (lib/server/data/elevators.json) at a public station.
import assert from "node:assert/strict";
import { test } from "node:test";
import data from "../../lib/server/data/elevators.json" with { type: "json" };
import type { Leg } from "../../lib/contract";
import { elevatorWork, STRAIGHT_MAX_M } from "../../lib/elevator-legs";
import { elevatorFor, type ElevatorData } from "../../lib/elevators";
import { distanceM, type LonLat } from "../../lib/geo";

const DATA = data as unknown as ElevatorData;
/** The S-Bahn stop as Transitous gives it (recorded 2027-01-06), without a track. */
const stop = { name: "S Schöneweide Bhf (Berlin)", lat: 52.45474, lon: 13.50973 };
/** Riding in from the north by Schnellerstraße. */
const approach: LonLat[] = [[13.5088, 52.459], [13.509, 52.4568], [13.5093, 52.456], [stop.lon, stop.lat]];
const building: LonLat = [13.50905, 52.45672];

test("BUG-080: at S Schöneweide the leg goes to an elevator on the platform, not the building on Schnellerstraße", () => {
  const elevator = elevatorFor(DATA, stop, "SUBURBAN", approach)!;
  assert.ok(elevator);
  assert.ok(distanceM([elevator.lon, elevator.lat], building) > 100, `${elevator.lat},${elevator.lon}`);
  assert.equal(elevator.offPlatform, undefined);
  assert.ok(distanceM([elevator.lon, elevator.lat], [stop.lon, stop.lat]) < 100);
});

test("BUG-080: an elevator off the platform is shown, but the leg isn't drawn to it across the station", () => {
  const leg: Leg = {
    mode: "BIKE",
    from: { name: "Schnellerstraße", lat: 52.459, lon: 13.5088 },
    to: stop,
    startTime: "2027-01-06T11:00:00Z",
    endTime: "2027-01-06T11:03:00Z",
    durationSec: 180,
    geometry: approach,
    realTime: false,
    elevator: { lat: building[1], lon: building[0], offPlatform: true },
  };
  assert.ok(distanceM(building, [stop.lon, stop.lat]) > STRAIGHT_MAX_M);
  assert.equal(elevatorWork(leg, true), null);
});
