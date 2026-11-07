import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import {
  ARRIVE_AFTER_MS,
  atDestination,
  atDestinationSince,
  buildTrack,
  hasArrived,
  locate,
  nextCountdown,
  type Track,
} from "../lib/trip";

// A made-up route going east along one line of latitude: about 68 m per 0.001° of longitude.
const LAT = 52.5;
const at = (lon: number): LonLat => [lon, LAT];
const T0 = Date.parse("2026-01-01T12:00:00Z");
const iso = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

function leg(mode: Leg["mode"], fromLon: number, toLon: number, startMin: number, endMin: number): Leg {
  const place = (lon: number) => ({ name: `Place ${lon}`, lat: LAT, lon });
  return {
    mode,
    ...(mode === "TRANSIT" ? { lineName: "S1", transitMode: "SUBURBAN" } : {}),
    from: place(fromLon),
    to: place(toLon),
    startTime: iso(startMin),
    endTime: iso(endMin),
    durationSec: (endMin - startMin) * 60,
    geometry: [at(fromLon), at(toLon)],
    realTime: false,
  };
}

function trackOf(...legs: Leg[]): Track {
  const itinerary: Itinerary = {
    startTime: legs[0].startTime,
    endTime: legs[legs.length - 1].endTime,
    durationSec: 0,
    transfers: 0,
    legs,
  };
  return buildTrack(itinerary);
}

// Bike to the station, the train, then bike to the destination at 13.03.
const DESTINATION = at(13.03);
const bikeTrainBike = () => trackOf(leg("BIKE", 13.0, 13.01, 0, 10), leg("TRANSIT", 13.01, 13.02, 12, 20), leg("BIKE", 13.02, 13.03, 20, 30));

function here(track: Track, position: LonLat, legIndex: number, accuracy = 10, speed = 0) {
  const progress = locate(track, position, legIndex, speed);
  return { progress, result: atDestination(track, progress, DESTINATION, position, accuracy, speed) };
}

test("at the destination on the final leg counts as being there", () => {
  assert.equal(here(bikeTrainBike(), DESTINATION, 2).result, true);
});

test("within 30 m counts, further away does not", () => {
  const track = bikeTrainBike();
  assert.equal(here(track, at(13.03 - 0.0003), 2).result, true); // about 20 m
  assert.equal(here(track, at(13.03 - 0.0006), 2).result, false); // about 41 m
});

test("near the destination on an earlier leg never counts", () => {
  // The train line passes the destination before the last bike leg starts.
  const track = trackOf(leg("TRANSIT", 13.03, 13.04, 0, 5), leg("BIKE", 13.04, 13.03, 5, 15));
  const progress = locate(track, DESTINATION, 0);
  assert.equal(progress.legIndex, 0);
  assert.equal(atDestination(track, progress, DESTINATION, DESTINATION, 5, 0), false);
});

test("a route passing its destination long before the end does not count", () => {
  const track = trackOf(leg("BIKE", 13.03, 13.05, 0, 10));
  const progress = locate(track, DESTINATION, 0);
  assert.ok(progress.remainingLegM > 100);
  assert.equal(atDestination(track, progress, DESTINATION, DESTINATION, 5, 0), false);
});

test("the end of the route counts when the pin itself is further away", () => {
  const track = bikeTrainBike();
  const pinInAPark: LonLat = [13.03, LAT + 0.002]; // about 220 m from the end of the route
  const progress = locate(track, at(13.03), 2);
  assert.equal(atDestination(track, progress, pinInAPark, at(13.03), 10, 0), true);
});

test("an imprecise fix says nothing and does not restart the wait", () => {
  const track = bikeTrainBike();
  assert.equal(here(track, DESTINATION, 2, 65).result, null);
  assert.equal(atDestinationSince(T0, null, T0 + 1000), T0);
  assert.equal(atDestinationSince(null, null, T0 + 1000), null);
});

test("passing through at train speed does not count", () => {
  assert.equal(here(bikeTrainBike(), DESTINATION, 2, 10, 15).result, false);
});

test("the trip ends only after staying there for the whole wait", () => {
  let since = atDestinationSince(null, true, T0);
  assert.equal(hasArrived(since, T0 + ARRIVE_AFTER_MS - 1), false);
  assert.equal(hasArrived(since, T0 + ARRIVE_AFTER_MS), true);
  // One fix away restarts it.
  since = atDestinationSince(since, false, T0 + 2000);
  assert.equal(since, null);
  assert.equal(hasArrived(since, T0 + 60_000), false);
  since = atDestinationSince(since, true, T0 + 3000);
  assert.equal(since, T0 + 3000);
});

test("a poor fix on a moving train does not jump to the bike leg after it", () => {
  const track = bikeTrainBike();
  const offTheLine: LonLat = [13.021, LAT + 0.0015];
  assert.equal(locate(track, offTheLine, 1, 20).legIndex, 1);
  // Stopped, the same fix may move on: the rider has probably got off.
  assert.equal(locate(track, offTheLine, 1, 0).legIndex, 2);
});

test("countdown on the bike to the train", () => {
  const track = bikeTrainBike();
  const halfway = locate(track, at(13.005), 0);
  const c = nextCountdown(track, halfway, T0 + 5 * 60_000);
  assert.equal(c.kind, "to-station");
  assert.equal(c.minutes, 5);
  assert.equal(c.kind === "to-station" && c.line.lineName, "S1");
  assert.equal(c.kind === "to-station" && c.missed, false);
});

test("countdown says when the train would be missed", () => {
  const track = bikeTrainBike();
  const start = locate(track, at(13.0), 0);
  // 10 minutes of riding left, and the train leaves in 4.
  const c = nextCountdown(track, start, T0 + 8 * 60_000);
  assert.equal(c.kind === "to-station" && c.missed, true);
});

test("countdown waiting for the train and on it", () => {
  const track = bikeTrainBike();
  const platform = locate(track, at(13.01), 1);
  assert.deepEqual(nextCountdown(track, platform, T0 + 9 * 60_000), { kind: "departure", minutes: 3 });
  const riding = locate(track, at(13.015), 1);
  assert.deepEqual(nextCountdown(track, riding, T0 + 15 * 60_000), { kind: "get-off", minutes: 5 });
});

test("countdown at the end of the bike leg already counts down to the departure", () => {
  const track = bikeTrainBike();
  const atStation = locate(track, at(13.01 - 0.0003), 0);
  assert.equal(atStation.legIndex, 0);
  assert.deepEqual(nextCountdown(track, atStation, T0 + 9 * 60_000), { kind: "departure", minutes: 3 });
});

test("countdown on the last leg goes to the destination", () => {
  const track = bikeTrainBike();
  const lastLeg = locate(track, at(13.025), 2);
  assert.deepEqual(nextCountdown(track, lastLeg, T0 + 25 * 60_000), { kind: "to-destination", minutes: 5 });
});
