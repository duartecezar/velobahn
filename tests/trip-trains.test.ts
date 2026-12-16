// Trip mode with any train that goes straight to the same get-off station: an earlier train
// boarded, the planned train cancelled, standing on the platform long after the planned time,
// and a train missed on the way to the station. A made-up route and made-up trains.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg, OtherTrain } from "../lib/contract";
import { formatClock } from "../lib/format";
import type { LonLat } from "../lib/geo";
import { buildTrack, estimateArrival, locate, movedOffOnTrain, nextCountdown, tripMoment } from "../lib/trip";
import { boardedTrain, cancelledText, earlierTrain, missedText, nextTrain, orTrainText, otherTrainBoarded, trainTaken } from "../lib/trip-trains";

// Going east along one line of latitude, about 68 m per 0.001° of longitude: 10 min by bike to
// the station, the S42 at minute 12 for 6 km with two stops, then 10 min by bike.
const LAT = 52.5;
const at = (lon: number): LonLat => [lon, LAT];
const T0 = Date.parse("2026-11-20T09:00:00Z");
const iso = (m: number) => new Date(T0 + m * 60_000).toISOString();
const place = (name: string, lon: number) => ({ name, lat: LAT, lon });
const s42: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S42",
  from: place("S Somewhere", 13.03),
  to: place("S Elsewhere", 13.12),
  startTime: iso(12),
  endTime: iso(24),
  durationSec: 720,
  geometry: [at(13.03), at(13.12)],
  stops: [
    { name: "S First", lat: LAT, lon: 13.06, departure: iso(16) },
    { name: "S Second", lat: LAT, lon: 13.09, departure: iso(20) },
  ],
  realTime: true,
};
const bike = (fromLon: number, toLon: number, startMin: number, endMin: number): Leg => ({
  mode: "BIKE",
  from: place(`Place ${fromLon}`, fromLon),
  to: place(`Place ${toLon}`, toLon),
  startTime: iso(startMin),
  endTime: iso(endMin),
  durationSec: (endMin - startMin) * 60,
  geometry: [at(fromLon), at(toLon)],
  realTime: false,
});
const itinerary: Itinerary = {
  startTime: iso(0),
  endTime: iso(34),
  durationSec: 34 * 60,
  transfers: 0,
  legs: [bike(13.0, 13.03, 0, 10), s42, bike(13.12, 13.15, 24, 34)],
};
const track = buildTrack(itinerary);
const ti = 1;
const START = Date.parse(s42.startTime);
const min = (m: number) => START + m * 60_000;
const rel = (m: number) => iso(12 + m);
/** A point a fraction of the way along the S42's line. */
const onLine = (f: number): LonLat => at(13.03 + f * 0.09);
const fresh = (speedMps: number) => ({ fresh: true, speedMps });

const train = (line: string, leaves: number, arrives: number, extra: Partial<OtherTrain> = {}): OtherTrain => ({
  line,
  mode: "SUBURBAN",
  time: rel(leaves),
  scheduledTime: rel(leaves),
  arrival: rel(arrives),
  track: "3",
  cancelled: false,
  ...extra,
});
// Minutes from the planned departure. The planned S42 (as the BVG lists it), an S9 four
// minutes earlier and one ten minutes later.
const ours = train("S42", 0, 12);
const s9early = train("S9", -4, 7);
const s9late = train("S9", 10, 21);
const trains = [s9early, ours, s9late];

test("waiting: another train leaving earlier is offered under the banner", () => {
  const p = locate(track, onLine(0.01), ti - 1, 0, 10);
  assert.equal(p.legIndex, ti);
  assert.equal(tripMoment(track, p, min(-6), fresh(0)).kind, "waiting");
  const earlier = earlierTrain(s42, trains, min(-6));
  assert.equal(earlier, s9early);
  assert.equal(orTrainText(earlier!, min(-6)), `or S9 in 2 min · Pl. 3 · arr. ${formatClock(rel(7))}`);
  // Once it has gone, nothing; nor when the BVG gave no list.
  assert.equal(earlierTrain(s42, trains, min(-3)), null);
  assert.equal(earlierTrain(s42, [], min(-6)), null);
});

test("an earlier S9 boarded: its line and arrival, the stops and minutes still from the position", () => {
  const onPlatform = locate(track, onLine(0.01), ti - 1, 0, 10);
  // Half a minute after the S9 left, the phone is past the platform at train speed.
  const moving = locate(track, onLine(0.15), ti, 14, 10);
  assert.equal(movedOffOnTrain(track, onPlatform, moving, 14), true);
  const boarded = boardedTrain(s42, trains, min(-3.5));
  assert.equal(boarded, s9early);
  const moment = tripMoment(track, moving, min(-3.5), fresh(14));
  assert.equal(moment.kind, "on-train");
  const withS9 = estimateArrival(track, moving, min(-3.5), fresh(14), Date.parse(boarded!.arrival!));
  // The S9's arrival, then the ride after it.
  const after = itinerary.legs.slice(ti + 1).reduce((sum, l) => sum + l.durationSec * 1000, 0);
  assert.equal(withS9.atMs, Date.parse(boarded!.arrival!) + after);
  // Our own S42, a little late: the plan stands.
  assert.equal(boardedTrain(s42, trains, min(1)), null);
  // Walking along the platform is not moving off.
  assert.equal(movedOffOnTrain(track, onPlatform, locate(track, onLine(0.06), ti, 1.2, 10), 1.2), false);
  // Moving off at a time no train left: the plan stands.
  assert.equal(boardedTrain(s42, trains, min(3)), null);
});

test("a later boarded train keeps its arrival when GPS goes stale; get off only by a firm fix (owner, 2026-12-16)", () => {
  const p = locate(track, onLine(0.4), ti, 14, 10);
  const endMs = Date.parse(s9late.arrival!);
  const now = min(13); // The planned train has arrived, but the boarded one has eight minutes left.
  const moment = tripMoment(track, p, now, { fresh: false }, endMs);
  assert.equal(moment.kind, "on-train");
  assert.equal(moment.kind === "on-train" && moment.minutes, 8);
  assert.equal(moment.kind === "on-train" && moment.stopsLeft, null);
  // At its arrival time with no fix: still on the train, never get off by the clock alone.
  for (const at of [min(20), min(21)]) assert.equal(tripMoment(track, p, at, { fresh: false }, endMs).kind, "on-train");
  // A firm fix near the station to get off at says it.
  const near = locate(track, onLine(0.9), ti, 14, 10);
  const warning = tripMoment(track, near, min(20), { fresh: true, firm: true, speedMps: 14 }, endMs);
  assert.equal(warning.kind === "get-off" && warning.here, false);
  const atStation = locate(track, onLine(0.999), ti, 0, 10);
  assert.equal(tripMoment(track, atStation, min(21), { fresh: true, firm: true, speedMps: 0 }, endMs).kind === "get-off", true);
  assert.equal(estimateArrival(track, p, min(20), { fresh: false }, endMs).atMs, min(31));
});

test("an earlier boarded train keeps its timetable before the planned departure; near arrival, get off only by a firm fix", () => {
  const endMs = Date.parse(s9early.arrival!);
  const platform = locate(track, onLine(0.01), ti, 14, 10);
  assert.equal(tripMoment(track, platform, min(-3.5), { fresh: false }, endMs).kind, "on-train");
  const p = locate(track, onLine(0.4), ti, 14, 10);
  assert.equal(tripMoment(track, p, min(6), { fresh: false }, endMs).kind, "on-train");
  assert.equal(tripMoment(track, locate(track, onLine(0.9), ti, 14, 10), min(6), { fresh: true, firm: true, speedMps: 14 }, endMs).kind, "get-off");
  assert.equal(estimateArrival(track, p, min(6), { fresh: false }, endMs).atMs, min(17));
});

test("the S42 cancelled with an S9 to the same station: take the S9, else as before", () => {
  const cancelled = [s9early, { ...ours, cancelled: true }, s9late];
  const instead = nextTrain(s42, cancelled, min(-2), true);
  assert.equal(instead, s9late);
  assert.equal(cancelledText(s42, instead!), `Your S42 is cancelled · take the S9 at ${formatClock(rel(10))}, Pl. 3`);
  assert.equal(nextTrain(s42, [{ ...ours, cancelled: true }], min(-2), true), null);
  assert.equal(nextTrain(s42, [], min(-2), true), null);
});

test("a cancelled planned train cannot win boarding detection", () => {
  const replacement = train("S9", 0, 12);
  const cancelled = [{ ...ours, cancelled: true }, replacement];
  assert.equal(boardedTrain(s42, cancelled, min(0.5)), replacement);
  assert.equal(
    otherTrainBoarded(s42, cancelled, min(2), { alongM: 1000, lengthM: 6000, stationM: 400 }),
    replacement,
  );
});

test("the position fallback cannot replace a planned train whose boarding was observed", () => {
  const on = { alongM: 2000, lengthM: 6000, stationM: 400 };
  const now = min(14);
  // With no observation on the platform, this position suggests the later S9.
  assert.equal(trainTaken(s42, trains, undefined, now, on), s9late);
  // An observation that fits no departure still leaves room for the position fallback.
  assert.equal(trainTaken(s42, trains, min(-20), now, on), s9late);
  // But moving off half a minute after our S42 left identified it; it is simply delayed.
  assert.equal(trainTaken(s42, trains, min(0.5), now, on), null);
  // A known alternative stays selected through missing fixes and refreshed lists too.
  assert.equal(trainTaken(s42, [], undefined, now, null, s9early), s9early);
  assert.equal(trainTaken(s42, trains, min(0.5), now, on, s9early), s9early);
});

test("standing on the platform 20 minutes after the planned time: still waiting, for the next train", () => {
  const p = locate(track, onLine(0.01), ti - 1, 0, 10);
  assert.equal(tripMoment(track, p, min(20), fresh(0)).kind, "waiting");
  assert.equal(tripMoment(track, p, min(20), fresh(0.8)).kind, "waiting");
  // Without a position, the timetable decides, as before.
  assert.equal(tripMoment(track, p, min(5), { fresh: false }).kind, "on-train");
  // The next train from the list: a later S42 counts too.
  const later = [...trains, train("S42", 22, 34), train("S41", 21, 40)];
  assert.equal(nextTrain(s42, later, min(20))?.line, "S42");
  assert.equal(nextTrain(s42, later, min(20))?.time, rel(22));
});

test("waiting at the far end of the platform does not expire with the timetable", () => {
  const p = locate(track, onLine(0.04), ti, 0, 10);
  assert.ok(p.alongM > 150 && p.alongM < 400);
  for (const minutes of [14, 15, 20, 40]) {
    assert.equal(tripMoment(track, p, min(minutes), fresh(0)).kind, "waiting");
  }
});

test("an earlier train moving through the station is already boarded", () => {
  for (const fraction of [0.01, 0.04]) {
    const p = locate(track, onLine(fraction), ti, 14, 10);
    assert.equal(tripMoment(track, p, min(-3.5), fresh(14)).kind, "on-train");
  }
});

test("missed on the way to the station: the next train to the same station from when the rider gets there", () => {
  const p = locate(track, at(13.01), ti - 1, 5, 10);
  assert.equal(p.legIndex, ti - 1);
  const now = min(2);
  const arrival = estimateArrival(track, p, now, fresh(5));
  assert.equal(arrival.missed, s42);
  assert.ok(arrival.missedReachMs! > now);
  assert.equal(nextCountdown(track, p, now, fresh(5)).kind, "to-station");
  const next = nextTrain(s42, trains, arrival.missedReachMs!, true);
  // The S42 left at 0 and the rider gets there at about 8.7: the S9 at 10.
  assert.equal(next, s9late);
  assert.equal(missedText(s42, next!), `You missed the S42 · next: S9 at ${formatClock(rel(10))}`);
});
