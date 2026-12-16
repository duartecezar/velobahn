// What a real ride depends on: moving from leg to leg, leaving the route and
// getting a new one, and the train's time from where it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg, Step } from "../lib/contract";
import { distanceM, projectOnLine, cumulativeDistances, turnAt, type LonLat } from "../lib/geo";
import {
  buildTrack,
  estimateArrival,
  locate,
  mayReroute,
  nextCountdown,
  offRouteAfter,
  offRouteProgress,
  offRouteSince,
  offRouteText,
  ON_ROUTE,
  remainingDistanceM,
  rerouteDue,
  tripMoment,
  type Gps,
  type OffRoute,
  type Reroutes,
  type Track,
} from "../lib/trip";

// A made-up ride going east along one line of latitude: about 68 m per 0.001° of longitude.
const LAT = 52.5;
const at = (lon: number, dLat = 0): LonLat => [lon, LAT + dLat];
const T0 = Date.parse("2026-01-01T12:00:00Z");
const iso = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const MIN = 60_000;

function leg(mode: Leg["mode"], fromLon: number, toLon: number, startMin: number, endMin: number, extra: Partial<Leg> = {}): Leg {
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
    ...extra,
  };
}

function trackOf(...legs: Leg[]): Track {
  const itinerary: Itinerary = { startTime: legs[0].startTime, endTime: legs.at(-1)!.endTime, durationSec: 0, transfers: 0, legs };
  return buildTrack(itinerary);
}

// Bike 13.00 → 13.01 (minutes 0–10), train to 13.05 (12–20), bike to 13.06 (20–30).
const ride = (trainExtra: Partial<Leg> = {}) =>
  trackOf(leg("BIKE", 13.0, 13.01, 0, 10), leg("TRANSIT", 13.01, 13.05, 12, 20, trainExtra), leg("BIKE", 13.05, 13.06, 20, 30));

const FRESH: Gps = { fresh: true, speedMps: 12 };

// ---- Moving from leg to leg

test("progress only moves forward: a later leg passing an earlier spot doesn't send the rider back", () => {
  // The last bike leg rides back west past the first one.
  const track = trackOf(leg("BIKE", 13.0, 13.01, 0, 10), leg("TRANSIT", 13.01, 13.05, 12, 20), leg("BIKE", 13.05, 13.0, 20, 40));
  assert.equal(locate(track, at(13.005), 2).legIndex, 2);
  assert.equal(locate(track, at(13.005), 0).legIndex, 0);
});

test("close to the current leg, a nearer later leg doesn't take over", () => {
  // The train line runs 20 m beside the bike path.
  const besideTrack = trackOf(
    leg("BIKE", 13.0, 13.02, 0, 10),
    leg("TRANSIT", 13.0, 13.02, 12, 20, { geometry: [at(13.0, 0.00018), at(13.02, 0.00018)] }),
  );
  assert.equal(locate(besideTrack, at(13.01, 0.00015), 0, 4).legIndex, 0);
});

test("standing at the platform at the end of the bike leg switches to the train", () => {
  const track = ride();
  const p = locate(track, at(13.0102), 0, 0);
  assert.equal(p.legIndex, 1);
});

test("moving at train speed next to the line switches to the train even before the bike leg's end", () => {
  const track = ride();
  assert.equal(locate(track, at(13.0098, 0.0002), 0, 15).legIndex, 1);
  // The same place at riding speed stays on the bike.
  assert.equal(locate(track, at(13.0098, 0.0002), 0, 4).legIndex, 0);
});

test("after the train the rider moves on to the last bike leg", () => {
  const track = ride();
  assert.equal(locate(track, at(13.055), 1, 4).legIndex, 2);
});

test("the next turn skips the departure step and counts down to the next one", () => {
  const steps: Step[] = [
    { direction: "DEPART", streetName: "A", distanceM: 0, at: at(13.0) },
    { direction: "LEFT", streetName: "B", distanceM: 0, at: at(13.005) },
    { direction: "RIGHT", streetName: "C", distanceM: 0, at: at(13.008) },
  ];
  const track = trackOf(leg("BIKE", 13.0, 13.01, 0, 10, { steps, geometry: [at(13.0), at(13.005), at(13.008), at(13.01)] }));
  let p = locate(track, at(13.001), 0);
  assert.equal(p.nextStep?.streetName, "B");
  assert.ok(Math.abs(p.distanceToNextStepM! - distanceM(at(13.001), at(13.005))) < 2);
  // Just past the left turn, the right one is next.
  p = locate(track, at(13.0055), 0);
  assert.equal(p.nextStep?.streetName, "C");
  p = locate(track, at(13.009), 0);
  assert.equal(p.nextStep, undefined);
});

test("distance left adds up the rest of this leg and every later leg", () => {
  const track = ride();
  const p = locate(track, at(13.005), 0);
  const expected = distanceM(at(13.005), at(13.01)) + distanceM(at(13.01), at(13.05)) + distanceM(at(13.05), at(13.06));
  assert.ok(Math.abs(remainingDistanceM(track, p) - expected) < 3);
});

// ---- Off the route and a new one

test("off route: counted only on bike legs, beyond 60 m", () => {
  const track = ride();
  const near = locate(track, at(13.005, 0.0004), 0); // about 45 m off
  const far = locate(track, at(13.005, 0.0009), 0); // about 100 m off
  assert.equal(offRouteSince(null, track, near, T0), null);
  assert.equal(offRouteSince(null, track, far, T0), T0);
  // Already off: the first moment stays.
  assert.equal(offRouteSince(T0, track, far, T0 + 5000), T0);
  // Back on the route: forgotten.
  assert.equal(offRouteSince(T0, track, near, T0 + 6000), null);
  // A train leg has no route to leave, however far the fix.
  const onTrain = locate(track, at(13.03, 0.0015), 1, 15);
  assert.equal(onTrain.legIndex, 1);
  assert.equal(offRouteSince(null, track, onTrain, T0), null);
});

test("on the train, a poor fix far away doesn't move the rider past the train", () => {
  const track = ride();
  // The train stands at a stop; the phone puts the rider 1.5 km off, beside the last bike leg.
  const wild = at(13.058, 0.0003);
  assert.equal(locate(track, wild, 1, 0, 1500).legIndex, 1);
  assert.equal(locate(track, wild, 1, null, 1500).legIndex, 1);
  // Nor straight from the first bike leg, skipping the train.
  assert.ok(locate(track, wild, 0, 0, 1500).legIndex <= 1);
  // A precise fix there does mean the rider got off and rides on.
  assert.equal(locate(track, wild, 1, 0, 10).legIndex, 2);
});

test("a poor fix still finds the train from the platform", () => {
  // Underground or under a roof, the platform fix can be poor; the train leg is next, so that's fine.
  assert.equal(locate(ride(), at(13.0102), 0, 0, 120).legIndex, 1);
});

test("no new route from a train: poor fixes and train speed never count as off route", () => {
  const track = ride();
  const far = locate(track, at(13.005, 0.0009), 0); // about 100 m off the first bike leg
  // A poor fix neither starts nor ends being off route.
  assert.equal(offRouteSince(null, track, far, T0, { accuracyM: 300 }), null);
  assert.equal(offRouteSince(T0, track, far, T0 + 5000, { accuracyM: 300 }), T0);
  // At train speed the rider is on a train, even if the bike leg before it never ended.
  assert.equal(offRouteSince(T0, track, far, T0 + 5000, { accuracyM: 10, speedMps: 15 }), null);
  // A precise fix at riding speed counts.
  assert.equal(offRouteSince(null, track, far, T0, { accuracyM: 10, speedMps: 4 }), T0);
});

test("a ride on the train with poor fixes at a stop asks for no new route", () => {
  const track = ride();
  const r: Reroutes = { lastAt: 0, inFlight: false, noneLeft: false };
  let legIndex = 1;
  let off: OffRoute = ON_ROUTE;
  // Two minutes of fixes: moving along the line, then standing at a stop with the phone
  // placing the rider up to 1.5 km away (wifi and phone masts, not GPS).
  for (let s = 0; s <= 120; s += 5) {
    const now = T0 + 14 * MIN + s * 1000;
    const moving = s < 60;
    const position = moving ? at(13.015 + s * 0.0002) : at(13.058, 0.0003 * (s % 3));
    const fix = moving ? { accuracyM: 20, speedMps: 12 } : { accuracyM: 900 + s, speedMps: 0 };
    const p = locate(track, position, legIndex, fix.speedMps, fix.accuracyM);
    legIndex = p.legIndex;
    off = offRouteAfter(off, track, p, now, fix);
    assert.equal(legIndex, 1, `still on the train after ${s} s`);
    assert.equal(rerouteDue(off, r, now), false, `no new route after ${s} s`);
  }
});

test("a late train with noisy fixes beside a road the last bike leg takes: never a bike banner before the get-off station", () => {
  // The train runs 13.01 → 13.05 and arrives three minutes late, at 23. The last bike leg turns
  // back west along a road 50 m north of the line, so a stopped train's fix can land on that road.
  const roadLat = 0.00045;
  const track = trackOf(
    leg("BIKE", 13.0, 13.01, 0, 10),
    leg("TRANSIT", 13.01, 13.05, 12, 20),
    leg("BIKE", 13.05, 13.02, 20, 30, { geometry: [at(13.05), at(13.05, roadLat), at(13.02, roadLat)] }),
  );
  const getOffStationLon = 13.05 - 400 / 68_000;
  let legIndex = 1;
  let last: { ms: number; accuracyM: number; speedMps: number } | null = null;
  for (let s = 13 * 60; s <= 23 * 60; s += 5) {
    const now = T0 + s * 1000;
    const lon = 13.01 + (0.04 * (s - 13 * 60)) / (10 * 60);
    const kind = (s / 5) % 4;
    // Minutes 20 to 22.5: no fix at all, past the planned arrival (a tunnel, a pocket).
    const gap = s >= 20 * 60 && s < 22.5 * 60;
    if (!gap && kind !== 3) {
      const fix =
        kind === 0
          ? { position: at(lon, 0.00036), accuracyM: 15, speedMps: 1 } // stopped, 40 m towards the road
          : kind === 1
            ? { position: at(lon), accuracyM: 20, speedMps: 12 }
            : { position: at(13.03, roadLat), accuracyM: 300, speedMps: 0 }; // on the road, but a poor fix
      const p = locate(track, fix.position, legIndex, fix.speedMps, fix.accuracyM);
      legIndex = p.legIndex;
      last = { ms: now, ...fix };
    }
    const progress = locate(track, at(lon), legIndex);
    const gps: Gps = { fresh: last !== null && now - last.ms < 30_000 && last.accuracyM <= 150, speedMps: last?.speedMps };
    const moment = tripMoment(track, { ...progress, legIndex }, now, gps);
    if (lon < getOffStationLon) {
      assert.equal(legIndex, 1, `on the train after ${s} s`);
      assert.notEqual(moment.kind, "riding", `a bike banner after ${s} s`);
    }
  }
  // Off the train and riding along that road: the bike leg.
  assert.equal(locate(track, at(13.045, roadLat), 1, 4, 10).legIndex, 2);
});

test("the first fix after boarding keeps the train even beside the later bike leg", () => {
  const roadLat = 0.00045;
  const track = trackOf(
    leg("BIKE", 13.0, 13.01, 0, 10),
    leg("TRANSIT", 13.01, 13.05, 12, 20),
    leg("BIKE", 13.05, 13.02, 20, 30, { geometry: [at(13.05), at(13.05, roadLat), at(13.02, roadLat)] }),
  );
  // No fix since the bike approach: this fix first finds the train, then the closer road.
  assert.equal(locate(track, at(13.03, 0.00036), 0, 1, 15).legIndex, 1);
  assert.equal(locate(track, at(13.03, 0.00036), 0, 12, 15).legIndex, 1);
  // A precise fix after getting off still moves straight to the last bike leg.
  assert.equal(locate(track, at(13.049, roadLat), 0, 4, 15).legIndex, 2);
});

test("past the planned arrival with no fresh fix, a late train is still being ridden: on the train, not riding, and no get off by the clock", () => {
  const track = ride();
  const onTrain = locate(track, at(13.04), 1, 12, 20);
  const moment = tripMoment(track, onTrain, T0 + 21 * MIN, { fresh: false });
  assert.equal(moment.kind, "on-train");
  // A fix on the bike leg after it moves on, as before.
  assert.equal(tripMoment(track, locate(track, at(13.055), 1, 4, 10), T0 + 21 * MIN, FRESH).kind, "riding");
});

test("off the route in a station, with poor fixes: a new route all the same when it is off by more than the error", () => {
  const track = ride();
  const far = locate(track, at(13.005, 0.0033), 0); // about 370 m off
  // 80 m out, 370 m off: off for sure, and by more than 150 m beyond the error, so after 5 s.
  assert.equal(offRouteSince(null, track, far, T0, { accuracyM: 80 }), T0);
  const off = offRouteAfter(offRouteAfter(ON_ROUTE, track, far, T0, { accuracyM: 80 }), track, far, T0 + 5000, { accuracyM: 80 });
  assert.deepEqual(off, { since: T0, farSince: T0 });
  assert.equal(rerouteDue(off, { lastAt: 0, inFlight: false, noneLeft: false }, T0 + 5000), true);
  // 100 m off with a 300 m error says nothing.
  const near = locate(track, at(13.005, 0.0009), 0);
  assert.equal(offRouteSince(null, track, near, T0, { accuracyM: 300 }), null);
});

test("off the route: the banner says a new route is coming, or why none comes", () => {
  const ok = { noneLeft: false };
  assert.equal(offRouteText(ok), "Finding a new route…");
  assert.equal(offRouteText(ok, true), "Couldn't find a new route");
  // Our server's daily routes are used up (owner, 2026-11-28: no limit per trip any more).
  assert.equal(offRouteText({ noneLeft: true }), "No new routes available today");
});

const RIDING: Reroutes = { lastAt: 0, inFlight: false, noneLeft: false };
const offFor = (since: number | null, farSince: number | null = null): OffRoute => ({ since, farSince });

test("a new route after 15 s more than 60 m off the route", () => {
  assert.equal(rerouteDue(offFor(T0), RIDING, T0 + 14_999), false);
  assert.equal(rerouteDue(offFor(T0), RIDING, T0 + 15_000), true);
  assert.equal(rerouteDue(ON_ROUTE, RIDING, T0 + 60_000), false);
});

test("a clear wrong turn: more than 150 m off for 5 s is enough", () => {
  const track = ride();
  const wrongTurn = locate(track, at(13.005, 0.0018), 0); // about 200 m off
  const slightly = locate(track, at(13.005, 0.0009), 0); // about 100 m off
  let off = offRouteAfter(ON_ROUTE, track, wrongTurn, T0, { accuracyM: 10, speedMps: 5 });
  off = offRouteAfter(off, track, wrongTurn, T0 + 5000, { accuracyM: 10, speedMps: 5 });
  assert.deepEqual(off, { since: T0, farSince: T0 });
  assert.equal(rerouteDue(off, RIDING, T0 + 4999), false);
  assert.equal(rerouteDue(off, RIDING, T0 + 5000), true);
  // Back to 100 m off: only the 60 m rule, so 15 s from the start.
  off = offRouteAfter(off, track, slightly, T0 + 6000, { accuracyM: 10, speedMps: 5 });
  assert.deepEqual(off, { since: T0, farSince: null });
  assert.equal(rerouteDue(off, RIDING, T0 + 14_000), false);
  assert.equal(rerouteDue(off, RIDING, T0 + 15_000), true);
  // An imprecise fix counts only beyond its error: 200 m off with 80 m of error is 120 m, not far.
  assert.deepEqual(offRouteAfter(ON_ROUTE, track, wrongTurn, T0, { accuracyM: 80 }), { since: T0, farSince: null });
});

test("one new route every 30 s at most, as many as the day's limit allows, never two at once", () => {
  assert.equal(mayReroute({ ...RIDING, lastAt: T0 }, T0 + 29_999), false);
  assert.equal(mayReroute({ ...RIDING, lastAt: T0 }, T0 + 30_000), true);
  // No limit per trip: the twentieth is as allowed as the first.
  assert.equal(mayReroute({ ...RIDING, lastAt: T0 + 20 * 30_000 }, T0 + 21 * 30_000), true);
  assert.equal(mayReroute({ ...RIDING, noneLeft: true }, T0), false);
  assert.equal(mayReroute({ ...RIDING, inFlight: true }, T0), false);
  assert.equal(rerouteDue(offFor(T0, T0), { ...RIDING, noneLeft: true }, T0 + 60_000), false);
});

test("tapping New route skips the 30 s wait but not the day's limit", () => {
  assert.equal(mayReroute({ ...RIDING, lastAt: T0 }, T0 + 5000, true), true);
  assert.equal(mayReroute({ ...RIDING, noneLeft: true }, T0, true), false);
  assert.equal(mayReroute({ ...RIDING, inFlight: true }, T0, true), false);
});

test("far off the route near its end: no fake arrival, what is left goes straight to the end", () => {
  // The last bike leg ends at 13.06. The rider is 13.055 and 400 m north: projecting snaps to the end.
  const track = ride();
  const position = at(13.059, 0.0036);
  const p = locate(track, position, 2, 4, 10);
  assert.equal(p.legIndex, 2);
  assert.ok(p.offRouteM > 350);
  const shown = offRouteProgress(track, p, position);
  assert.equal(shown.nextStep, undefined);
  assert.ok(Math.abs(shown.remainingLegM - distanceM(position, at(13.06))) < 1);
  assert.ok(remainingDistanceM(track, shown) > 350);
  // Minutes from that straight line at the leg's pace, not "Under a minute".
  const countdown = nextCountdown(track, shown, T0 + 25 * MIN, FRESH);
  assert.equal(countdown.kind, "to-destination");
  assert.ok(countdown.minutes >= 1);
  assert.ok(estimateArrival(track, shown, T0 + 25 * MIN).atMs > T0 + 25 * MIN + 60_000);
});

// ---- Arrival estimate

test("arrival: bikes go at the planned pace, a train that would be missed is flagged and costs its ride", () => {
  const track = ride();
  // Halfway along the first bike leg at minute 5: on time.
  const onTime = estimateArrival(track, locate(track, at(13.005), 0), T0 + 5 * MIN);
  assert.equal(Math.round((onTime.atMs - T0) / MIN), 30);
  assert.equal(onTime.missed, undefined);
  assert.equal(onTime.delayMin, 0);
  // At the start at minute 8: 10 minutes of riding, the train leaves at 12.
  const late = estimateArrival(track, locate(track, at(13.0), 0), T0 + 8 * MIN);
  assert.equal(late.missed?.lineName, "S1");
  // Arrive at the station at 18, an assumed train at once (8 min), then 10 on the bike: 36.
  assert.equal(Math.round((late.atMs - T0) / MIN), 36);
  assert.equal(late.delayMin, 6);
});

// ---- The train's time from where it is

const stops = (...list: [number, number][]) => list.map(([lon, min], i) => ({ name: `Stop ${i + 1}`, lat: LAT, lon, departure: iso(min) }));

test("train time: without a stop list, the planned time runs evenly along the line", () => {
  const track = ride();
  // A quarter of the way at minute 12: planned minute 14, so 6 minutes left.
  const p = locate(track, at(13.02), 1, 12);
  assert.deepEqual(nextCountdown(track, p, T0 + 12 * MIN, FRESH), { kind: "get-off", minutes: 6 });
});

test("train time: standing at a stop longer than planned makes the arrival later", () => {
  const track = ride({ stops: stops([13.03, 16]) });
  const atStop = locate(track, at(13.03), 1, 0);
  const now = estimateArrival(track, atStop, T0 + 16 * MIN, { fresh: true, speedMps: 0 });
  const later = estimateArrival(track, atStop, T0 + 18 * MIN, { fresh: true, speedMps: 0 });
  assert.equal(later.atMs - now.atMs, 2 * MIN);
});

test("train time: a stop out of order in the data is ignored, not run backwards", () => {
  // The second stop's time is before the first one's: bad data.
  const track = ride({ stops: stops([13.02, 15], [13.03, 14], [13.04, 18]) });
  const m = tripMoment(track, locate(track, at(13.035), 1, 12), T0 + 16 * MIN, FRESH);
  assert.equal(m.kind, "on-train");
  // Between 13.02 (minute 15) and 13.04 (minute 18): planned 17.25, so 3 minutes to the end at 20.
  assert.equal(m.kind === "on-train" && m.minutes, 3);
});

test("train time: before it leaves, the platform keeps the timetable, not the position", () => {
  const track = ride();
  const platform = locate(track, at(13.0102), 1, 0);
  const a = estimateArrival(track, platform, T0 + 11 * MIN, FRESH);
  assert.equal(Math.round((a.atMs - T0) / MIN), 30);
});

test("train time: an old fix falls back to the timetable", () => {
  const track = ride();
  const p = locate(track, at(13.045), 1, 12);
  const fresh = estimateArrival(track, p, T0 + 13 * MIN, FRESH);
  const stale = estimateArrival(track, p, T0 + 13 * MIN, { fresh: false });
  assert.ok(fresh.atMs < stale.atMs);
  assert.equal(Math.round((stale.atMs - T0) / MIN), 30);
});

// ---- Geometry under all of it

test("projection: the closest point, how far along and how far off", () => {
  const line: LonLat[] = [at(13.0), at(13.01), at(13.01, 0.01)];
  const cumulative = cumulativeDistances(line);
  const p = projectOnLine(line, cumulative, at(13.005, 0.0005));
  assert.ok(Math.abs(p.alongM - distanceM(at(13.0), at(13.005))) < 2);
  assert.ok(Math.abs(p.offsetM - distanceM(at(13.005), at(13.005, 0.0005))) < 2);
  // Beyond the end it clamps to the last point.
  const beyond = projectOnLine(line, cumulative, at(13.01, 0.02));
  assert.ok(Math.abs(beyond.alongM - cumulative.at(-1)!) < 1);
});

test("turns are read from the shape of the line", () => {
  const north = 0.001;
  assert.equal(turnAt([at(13.0), at(13.001), at(13.001, north)], 1), "LEFT");
  assert.equal(turnAt([at(13.0), at(13.001), at(13.001, -north)], 1), "RIGHT");
  assert.equal(turnAt([at(13.0), at(13.001), at(13.002)], 1), "CONTINUE");
});
