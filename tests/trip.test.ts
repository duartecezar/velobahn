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
  estimateArrival,
  nextCountdown,
  tripMoment,
  type Gps,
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

test("at the destination by another way than the route: it counts, however much of the route is left", () => {
  // The last leg goes on 1.4 km past the pin; the rider came along a path the route doesn't take.
  const track = trackOf(leg("BIKE", 13.0, 13.01, 0, 10), leg("BIKE", 13.01, 13.05, 10, 20));
  const pin: LonLat = [13.03, LAT + 0.0015]; // about 170 m north of the route
  const nearPin: LonLat = [13.03, LAT + 0.0013]; // about 22 m from the pin
  const progress = locate(track, nearPin, 1);
  assert.ok(progress.remainingLegM > 100);
  assert.equal(atDestination(track, progress, pin, nearPin, 10, 1), true);
  // Off the route with the progress left on an earlier leg (another way from the start): there too.
  assert.ok(progress.offRouteM > 60);
  assert.equal(atDestination(track, { ...progress, legIndex: 0 }, pin, nearPin, 10, 1), true);
  // Still a good fix only, and no more than 30 m.
  assert.equal(atDestination(track, progress, pin, nearPin, 65, 1), null);
  assert.equal(atDestination(track, progress, pin, [13.03, LAT + 0.001], 10, 1), false);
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

// ---- The moment of the trip, which decides how the banner looks.

const GOOD: Gps = { fresh: true, firm: true, speedMps: 0 };
const MOVING: Gps = { fresh: true, firm: true, speedMps: 12 };
const NO_GPS: Gps = { fresh: false };

// A longer train ride than above: bike to 13.01, train to 13.05 (about 2.7 km, minutes 12 to 20), bike to 13.06.
const longRide = () => trackOf(leg("BIKE", 13.0, 13.01, 0, 10), leg("TRANSIT", 13.01, 13.05, 12, 20), leg("BIKE", 13.05, 13.06, 20, 30));

/** The same, with three stops on the way at 13.02, 13.03 and 13.04, left at minutes 14, 16 and 18. */
function withStops(track: Track): Track {
  const legs = track.legs.map((t) => t.leg);
  legs[1] = {
    ...legs[1],
    stops: [13.02, 13.03, 13.04].map((lon, i) => ({ name: `Stop ${i + 1}`, lat: LAT, lon, departure: iso(14 + i * 2) })),
  };
  return trackOf(...legs);
}

test("moment: riding on the first bike leg", () => {
  const track = longRide();
  assert.equal(tripMoment(track, locate(track, at(13.003), 0), T0 + 3 * 60_000, GOOD).kind, "riding");
});

test("moment: at the station before the train leaves is waiting", () => {
  const track = longRide();
  const m = tripMoment(track, locate(track, at(13.01 - 0.0003), 0), T0 + 9 * 60_000, GOOD);
  assert.equal(m.kind, "waiting");
  assert.equal(m.kind === "waiting" && m.leg.lineName, "S1");
});

test("moment: with no GPS, the timetable says waiting between the bike and the train", () => {
  const track = longRide();
  assert.equal(tripMoment(track, null, T0 + 11 * 60_000, NO_GPS).kind, "waiting");
  assert.equal(tripMoment(track, null, T0 + 5 * 60_000, NO_GPS).kind, "riding");
});

test("moment: a late train, rider still standing on the platform, is still awaited", () => {
  const track = longRide();
  const platform = locate(track, at(13.0102), 1);
  assert.equal(tripMoment(track, platform, T0 + 14 * 60_000, GOOD).kind, "waiting");
  // Moving at train speed, it has left.
  assert.equal(tripMoment(track, platform, T0 + 14 * 60_000, MOVING).kind, "on-train");
});

test("moment: on the train, stops left by position", () => {
  const track = withStops(longRide());
  const m = tripMoment(track, locate(track, at(13.025), 1, 12), T0 + 13 * 60_000, MOVING);
  assert.equal(m.kind === "on-train" && m.stopsLeft, 3);
});

test("moment: an earlier train than planned counts stops and minutes from where it is", () => {
  const track = withStops(longRide());
  // At minute 13 the timetable has the train just past its first kilometre; it is already past the second stop.
  const progress = locate(track, at(13.035), 1, 12);
  const m = tripMoment(track, progress, T0 + 13 * 60_000, MOVING);
  assert.equal(m.kind, "on-train");
  assert.equal(m.kind === "on-train" && m.stopsLeft, 2);
  // Halfway from the second stop (minute 16) to the third (18): planned minute 17, so 3 minutes to the end (20).
  assert.equal(m.kind === "on-train" && m.minutes, 3);
  const arrival = estimateArrival(track, progress, T0 + 13 * 60_000, MOVING);
  // 3 minutes on the train, then 10 on the bike: 7 minutes earlier than planned.
  assert.equal(Math.round((arrival.atMs - T0) / 60_000), 26);
  assert.equal(arrival.delayMin, 0);
});

test("moment: a later train than planned counts from where it is too", () => {
  const track = withStops(longRide());
  // At minute 17 the timetable has it past the third stop; it is only just past the first.
  const progress = locate(track, at(13.025), 1, 12);
  const m = tripMoment(track, progress, T0 + 17 * 60_000, MOVING);
  assert.equal(m.kind === "on-train" && m.stopsLeft, 3);
  // Planned minute 15 there, so 5 minutes to the end.
  assert.equal(m.kind === "on-train" && m.minutes, 5);
  assert.equal(estimateArrival(track, progress, T0 + 17 * 60_000, MOVING).delayMin, 2);
  assert.deepEqual(nextCountdown(track, progress, T0 + 17 * 60_000, MOVING), { kind: "get-off", minutes: 5 });
});

test("moment: with no fresh fix, minutes and arrival come from the timetable, and no stop count", () => {
  const track = withStops(longRide());
  const progress = locate(track, at(13.035), 1, 12);
  const m = tripMoment(track, progress, T0 + 13 * 60_000, NO_GPS);
  assert.equal(m.kind === "on-train" && m.stopsLeft, null);
  assert.equal(m.kind === "on-train" && m.minutes, 7);
  assert.equal(Math.round((estimateArrival(track, progress, T0 + 13 * 60_000).atMs - T0) / 60_000), 30);
});

test("moment: in a tunnel with no fix, no stop count: the timetable's may be a later train's (roadmap, 2026-12-16)", () => {
  const track = withStops(longRide());
  const lastFix = locate(track, at(13.015), 1, 12);
  const m = tripMoment(track, lastFix, T0 + 16.5 * 60_000, NO_GPS);
  assert.equal(m.kind === "on-train" && m.stopsLeft, null);
  // An old fix, or a poor one, is no better.
  assert.equal((m => m.kind === "on-train" && m.stopsLeft)(tripMoment(track, lastFix, T0 + 16.5 * 60_000, { fresh: true, firm: false, speedMps: 12 })), null);
  // A firm fix counts them again, by where the train is.
  assert.equal((m => m.kind === "on-train" && m.stopsLeft)(tripMoment(track, lastFix, T0 + 16.5 * 60_000, MOVING)), 4);
});

test("moment: leaving the last stop before yours is time to get off, by a firm fix only (owner, 2026-12-16)", () => {
  const track = withStops(longRide());
  assert.equal(tripMoment(track, null, T0 + 18 * 60_000, NO_GPS).kind, "on-train");
  const pastLastStop = locate(track, at(13.0412), 1, 12);
  assert.equal(tripMoment(track, pastLastStop, T0 + 15 * 60_000, MOVING).kind, "get-off");
});

test("moment: with no stop list, the time is shown; within 800 m by a firm fix, time to get off", () => {
  const track = longRide();
  const m = tripMoment(track, locate(track, at(13.02), 1, 12), T0 + 13 * 60_000, MOVING);
  assert.equal(m.kind === "on-train" && m.stopsLeft, null);
  // By the timetable alone, never (owner, 2026-12-16).
  assert.equal(tripMoment(track, null, T0 + 18 * 60_000 + 40_000, NO_GPS).kind, "on-train");
  assert.equal(tripMoment(track, locate(track, at(13.039), 1, 12), T0 + 15 * 60_000, MOVING).kind, "get-off");
});

test("moment: an early train near the station to get off at warns by position", () => {
  const track = longRide();
  // About 600 m before the end, with 6 minutes left on the timetable.
  const m = tripMoment(track, locate(track, at(13.041), 1, 12), T0 + 14 * 60_000, MOVING);
  assert.equal(m.kind, "get-off");
  assert.equal(m.kind === "get-off" && m.here, false);
  const atStation = tripMoment(track, locate(track, at(13.0495), 1, 0), T0 + 14 * 60_000, GOOD);
  assert.equal(atStation.kind === "get-off" && atStation.here, true);
});

test("moment: a delayed train with no fix gets no warning at the planned time: it may still be stops away (owner, 2026-12-16)", () => {
  const track = longRide();
  assert.equal(tripMoment(track, locate(track, at(13.015), 1, 12), T0 + 19 * 60_000, NO_GPS).kind, "on-train");
});

test("moment: after the train, the last bike leg is riding again", () => {
  const track = longRide();
  assert.equal(tripMoment(track, locate(track, at(13.055), 2), T0 + 25 * 60_000, GOOD).kind, "riding");
  assert.equal(tripMoment(track, null, T0 + 25 * 60_000, NO_GPS).kind, "riding");
});
