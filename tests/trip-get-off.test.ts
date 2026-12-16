// Getting off (owner, 2026-12-04 and 2026-12-16): "Get off at the next stop" and "Get off here"
// only when a recent, precise fix puts the rider past the last stop before the station to get off at;
// never from the timetable alone (a later train than planned was told to get off two stops early);
// and staying on past the station gets a new route. A made-up line going east, about 68 m per 0.001°.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { phraseOf } from "../lib/spoken-alerts";
import { buildTrack, FIRM_FIX_M, FIRM_FIX_MS, gpsOf, locate, stayedOn, STAYED_ON_M, tripMoment, type Gps, type Track } from "../lib/trip";

const LAT = 52.5;
const at = (lon: number, dLat = 0): LonLat => [lon, LAT + dLat];
const T0 = Date.parse("2026-01-01T12:00:00Z");
const iso = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const MIN = 60_000;

function leg(mode: Leg["mode"], fromLon: number, toLon: number, startMin: number, endMin: number, extra: Partial<Leg> = {}): Leg {
  const place = (lon: number) => ({ name: `Place ${lon}`, lat: LAT, lon });
  return {
    mode,
    ...(mode === "TRANSIT" ? { lineName: "U8", transitMode: "SUBWAY" } : {}),
    from: place(fromLon),
    to: place(toLon),
    startTime: iso(startMin),
    endTime: iso(endMin),
    durationSec: (endMin - startMin) * 60,
    geometry: [at(fromLon), at(toLon)],
    realTime: false,
    ...extra,
  };
}
function trackOf(...legs: Leg[]): Track {
  const itinerary: Itinerary = { startTime: legs[0].startTime, endTime: legs.at(-1)!.endTime, durationSec: 0, transfers: 0, legs };
  return buildTrack(itinerary);
}
// Bike to 13.01, then a train to 13.05 (minutes 12–20) stopping at 13.02, 13.03 and 13.04 (left at 14, 16, 18), bike to 13.06.
const stops = [13.02, 13.03, 13.04].map((lon, i) => ({ name: `Stop ${i + 1}`, lat: LAT, lon, departure: iso(14 + i * 2) }));
const ride = () => trackOf(leg("BIKE", 13.0, 13.01, 0, 10), leg("TRANSIT", 13.01, 13.05, 12, 20, { stops }), leg("BIKE", 13.05, 13.06, 20, 30));

const FIRM: Gps = { fresh: true, firm: true, speedMps: 12 };
const STANDING: Gps = { fresh: true, firm: true, speedMps: 0 };
const NO_FIX: Gps = { fresh: false };

test("one rule for a fix that can say get off: under 20 s old and within 100 m", () => {
  assert.equal(FIRM_FIX_MS, 20_000);
  assert.equal(FIRM_FIX_M, 100);
  const now = T0;
  assert.deepEqual(gpsOf({ atMs: now - 5_000, accuracyM: 30, speedMps: 12 }, now), { fresh: true, firm: true, speedMps: 12 });
  // 25 s old, or 120 m: still fresh enough to draw the rider, not to say get off.
  assert.deepEqual(gpsOf({ atMs: now - 25_000, accuracyM: 30, speedMps: 12 }, now), { fresh: true, firm: false, speedMps: 12 });
  assert.deepEqual(gpsOf({ atMs: now - 5_000, accuracyM: 120, speedMps: 12 }, now), { fresh: true, firm: false, speedMps: 12 });
  // Back from the background, the last fix a minute old: neither.
  assert.deepEqual(gpsOf({ atMs: now - 60_000, accuracyM: 10, speedMps: 0 }, now), { fresh: false, firm: false, speedMps: 0 });
  assert.deepEqual(gpsOf(null, now), { fresh: false, firm: false });
});

test("a later train than planned, underground with no fix: never get off by the timetable, at the planned arrival or after", () => {
  const track = ride();
  const lastFix = locate(track, at(13.015), 1, 12);
  for (const minute of [18, 19, 20, 22]) {
    const m = tripMoment(track, lastFix, T0 + minute * MIN, NO_FIX);
    assert.equal(m.kind, "on-train", `minute ${minute}`);
    assert.equal(phraseOf(m), null);
  }
  assert.equal(tripMoment(track, null, T0 + 19 * MIN, NO_FIX).kind, "on-train");
  // A fix that is fresh but not firm says nothing about getting off either.
  const past = locate(track, at(13.045), 1, 12);
  assert.equal(tripMoment(track, past, T0 + 19 * MIN, { fresh: true, firm: false, speedMps: 12 }).kind, "on-train");
});

test("a firm fix past the last stop before yours: get off at the next stop; within 200 m of it: get off here", () => {
  const track = ride();
  const past = tripMoment(track, locate(track, at(13.0412), 1, 12), T0 + 15 * MIN, FIRM);
  assert.equal(past.kind === "get-off" && past.here, false);
  assert.equal(phraseOf(past)?.kind, "next");
  const here = tripMoment(track, locate(track, at(13.0495), 1, 0), T0 + 25 * MIN, STANDING);
  assert.equal(here.kind === "get-off" && here.here, true);
  assert.equal(phraseOf(here)?.kind, "now");
});

test("stops close together: 700 m before the station, with one more stop ahead, is not yet the next stop", () => {
  // U-Bahn spacing: stops 600 m apart, the last one 600 m before the station to get off at.
  const close = [13.0312, 13.0400].map((lon, i) => ({ name: `Stop ${i + 1}`, lat: LAT, lon, departure: iso(14 + i * 2) }));
  const track = trackOf(leg("BIKE", 13.0, 13.01, 0, 10), leg("TRANSIT", 13.01, 13.0488, 12, 20, { stops: close }), leg("BIKE", 13.0488, 13.06, 20, 30));
  const before = tripMoment(track, locate(track, at(13.0385), 1, 12), T0 + 15 * MIN, FIRM);
  assert.equal(before.kind === "on-train" && before.stopsLeft, 2);
  assert.equal(tripMoment(track, locate(track, at(13.041), 1, 12), T0 + 15 * MIN, FIRM).kind, "get-off");
});

test("no stop in between: only a firm fix says it, the banner near the station (800 m or 90 s by where the train is), the voice as soon as it leaves", () => {
  const track = trackOf(leg("BIKE", 13.0, 13.01, 0, 10), leg("TRANSIT", 13.01, 13.05, 12, 20), leg("BIKE", 13.05, 13.06, 20, 30));
  assert.equal(tripMoment(track, null, T0 + 19.5 * MIN, NO_FIX).kind, "on-train");
  assert.equal(tripMoment(track, locate(track, at(13.03), 1, 12), T0 + 15 * MIN, FIRM).kind, "on-train");
  assert.equal(tripMoment(track, locate(track, at(13.041), 1, 12), T0 + 15 * MIN, FIRM).kind, "get-off");
  // No stop in between (the server leaves the empty list out): the voice says the next station is the
  // one as soon as a firm fix has the rider on the moving train; never by the timetable.
  assert.equal(phraseOf(tripMoment(track, locate(track, at(13.02), 1, 12), T0 + 13 * MIN, FIRM))?.kind, "next");
  assert.equal(phraseOf(tripMoment(track, locate(track, at(13.02), 1, 12), T0 + 13 * MIN, NO_FIX)), null);
});

test("stayed on: a firm fix at train speed 500 m past the station to get off at", () => {
  const track = ride();
  assert.equal(STAYED_ON_M, 500);
  const end: LonLat = at(13.05);
  // Along the line past the station, 600 m on, at train speed.
  const beyond = at(13.05 + 600 / 68_000);
  const progress = locate(track, beyond, 1, 12, 20);
  assert.equal(stayedOn(track, progress, beyond, FIRM), 1);
  // 300 m on: still at the end of the platform, or just leaving it.
  const near = at(13.05 + 300 / 68_000);
  assert.equal(stayedOn(track, locate(track, near, 1, 12, 20), near, FIRM), null);
  // Not without a firm fix, nor riding the bike away from the station.
  assert.equal(stayedOn(track, progress, beyond, { fresh: true, firm: false, speedMps: 12 }), null);
  assert.equal(stayedOn(track, progress, beyond, { fresh: true, firm: true, speedMps: 5 }), null);
  // Before the station, on the line: not past it.
  const before = at(13.04);
  assert.equal(stayedOn(track, locate(track, before, 1, 12, 20), before, FIRM), null);
  assert.ok(end);
});
