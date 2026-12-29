// BUG-079 (owner, 2026-12-29, trip mode): the ride to a station went round by a parallel street
// and back to one end of the platform: BRouter's piece to the elevator was taken however long it
// was. Now a piece more than twice its straight line (plus 60 m), or a ride to the elevator more
// than 250 m longer than Transitous' own leg, isn't taken: the leg stays as Transitous gave it, its
// elevator still shown. The station, its elevator and the lines are drawn by hand at the place of
// S Hermannstr.; they are not its real elevators.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BikeRoute, Leg } from "../../lib/contract";
import { elevatorWork, legViaElevator, viaElevators } from "../../lib/elevator-legs";
import type { LonLat } from "../../lib/geo";

/** A street elevator 150 m along the street from the middle of the platform. */
const elevator: LonLat = [13.4340, 52.4671];
const stop = { name: "S Hermannstr. (Berlin)", lat: 52.4673, lon: 13.4318 };
/** From the south along the street, then to the stop in the middle of the platform. */
const line: LonLat[] = [[13.4254, 52.4620], [13.4304, 52.4653], [13.4318, 52.4666], [stop.lon, stop.lat]];
const leg: Leg = {
  mode: "BIKE",
  from: { name: "Hermannstraße", lat: 52.4620, lon: 13.4254 },
  to: stop,
  startTime: "2027-01-06T12:40:00Z",
  endTime: "2027-01-06T12:46:00Z",
  durationSec: 360,
  distanceM: 790,
  geometry: line,
  realTime: false,
  elevator: { lat: elevator[1], lon: elevator[0], platform: "1/2", street: "Hermannstraße" },
};
/** BRouter's piece round the block and back. */
const roundabout = (from: LonLat): BikeRoute => ({
  geometry: [from, [13.4404, 52.4660], [13.4427, 52.4685], [13.4354, 52.4677], elevator],
  lengthM: 1900,
  cobblestonesM: 0,
  steps: [],
});

test("BUG-079: a piece to the elevator going round the block isn't taken", async () => {
  const work = elevatorWork(leg, true)!;
  assert.equal(work.kind, "route");
  assert.ok(work.kind === "route");
  assert.equal(legViaElevator(leg, true, work, roundabout(work.from)), null);
  // Through the whole flow: the leg stays as it was, its elevator still on it.
  const it = { startTime: leg.startTime, endTime: leg.endTime, durationSec: 360, transfers: 0, legs: [leg, { ...leg, mode: "TRANSIT" as const, transitMode: "SUBURBAN", lineName: "S42", from: stop, to: { name: "S Neukölln (Berlin)", lat: 52.4693, lon: 13.4428 }, startTime: "2027-01-06T12:48:00Z", endTime: "2027-01-06T12:55:00Z", elevator: undefined }] };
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
