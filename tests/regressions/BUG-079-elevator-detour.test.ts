// BUG-079 (owner, 2026-12-29, trip mode at S Greifswalder Str.): the ride to the station went
// round by Storkower Straße and back to one end of the platform: BRouter's piece to the elevator
// was taken however long it was. Now a piece more than twice its straight line (plus 60 m), or a
// ride to the elevator more than 250 m longer than Transitous' own leg, isn't taken: the leg stays
// as Transitous gave it, its elevator still shown. The elevator is the real one (OpenStreetMap,
// lib/server/data/elevators.json); the lines are drawn by hand along public streets.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BikeRoute, Leg } from "../../lib/contract";
import { elevatorWork, legViaElevator, viaElevators } from "../../lib/elevator-legs";
import type { LonLat } from "../../lib/geo";

/** The street elevator of S Greifswalder Str., on Greifswalder Straße. */
const elevator: LonLat = [13.43875, 52.54034];
const stop = { name: "S Greifswalder Str. (Berlin)", lat: 52.5405, lon: 13.4366 };
/** From the south along Greifswalder Straße, then to the stop in the middle of the platform. */
const line: LonLat[] = [[13.4302, 52.5352], [13.4352, 52.5385], [13.4366, 52.5398], [stop.lon, stop.lat]];
const leg: Leg = {
  mode: "BIKE",
  from: { name: "Greifswalder Straße", lat: 52.5352, lon: 13.4302 },
  to: stop,
  startTime: "2027-01-06T12:40:00Z",
  endTime: "2027-01-06T12:46:00Z",
  durationSec: 360,
  distanceM: 790,
  geometry: line,
  realTime: false,
  elevator: { lat: elevator[1], lon: elevator[0], platform: "1/2", street: "Greifswalder Straße" },
};
/** BRouter's piece by Storkower Straße and back. */
const roundabout = (from: LonLat): BikeRoute => ({
  geometry: [from, [13.4452, 52.5392], [13.4475, 52.5417], [13.4402, 52.5409], elevator],
  lengthM: 1900,
  cobblestonesM: 0,
  steps: [],
});

test("BUG-079: a piece to the elevator going round by Storkower Straße isn't taken", async () => {
  const work = elevatorWork(leg, true)!;
  assert.equal(work.kind, "route");
  assert.ok(work.kind === "route");
  assert.equal(legViaElevator(leg, true, work, roundabout(work.from)), null);
  // Through the whole flow: the leg stays as it was, its elevator still on it.
  const it = { startTime: leg.startTime, endTime: leg.endTime, durationSec: 360, transfers: 0, legs: [leg, { ...leg, mode: "TRANSIT" as const, transitMode: "SUBURBAN", lineName: "S41", from: stop, to: { name: "S Ostkreuz", lat: 52.503, lon: 13.469 }, startTime: "2027-01-06T12:48:00Z", endTime: "2027-01-06T12:55:00Z", elevator: undefined }] };
  const done = await viaElevators(it, Date.parse("2027-01-06T12:30:00Z"), async (from) => roundabout(from));
  assert.equal(done.legs[0], leg);
});

test("BUG-079: a short piece to the same elevator is still taken", () => {
  const work = elevatorWork(leg, true)!;
  assert.ok(work.kind === "route");
  const straight: BikeRoute = { geometry: [work.from, elevator], lengthM: 150, cobblestonesM: 0, steps: [] };
  const moved = legViaElevator(leg, true, work, straight);
  assert.ok(moved);
  assert.equal(moved.viaElevator, true);
});
