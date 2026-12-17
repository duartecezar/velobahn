// Staying on the same train to a later stop when the ride from there is shorter (owner, 2026-12-04:
// "get off at S Baumschulenweg, ride 13 min", when staying to S Schöneweide meant about 5 min).
// Transitous answers both and keeps the earlier stop when it arrives about as early. Made-up
// stations and times; the shape is the one Transitous gave for that trip.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import { withLaterStops } from "../lib/later-stop";

const T0 = Date.parse("2026-12-17T15:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const stop = (name: string) => ({ name, lat: 52.45, lon: 13.5 });

function leg(mode: Leg["mode"], startMin: number, endMin: number, from: string, to: string, extra: Partial<Leg> = {}): Leg {
  return {
    mode,
    from: stop(from),
    to: stop(to),
    startTime: iso(startMin),
    endTime: iso(endMin),
    durationSec: (endMin - startMin) * 60,
    geometry: [[13.5, 52.45], [13.51, 52.46]],
    realTime: true,
    ...extra,
  };
}
const train = (line: string, startMin: number, endMin: number, from: string, to: string, passed: string[]) =>
  leg("TRANSIT", startMin, endMin, from, to, { lineName: line, transitMode: "SUBURBAN", stops: passed.map(stop) });
const trip = (legs: Leg[], transfers = 0): Itinerary => ({
  startTime: legs[0].startTime,
  endTime: legs.at(-1)!.endTime,
  durationSec: (Date.parse(legs.at(-1)!.endTime) - Date.parse(legs[0].startTime)) / 1000,
  transfers,
  legs,
});
const lines = (it: Itinerary) => it.legs.map((l) => (l.mode === "TRANSIT" ? `${l.lineName}>${l.to.name}` : `${l.mode}${l.durationSec / 60}`)).join(" ");

// The S8 gets off at Baumschulenweg (min 8) and rides 11 min; the same S8 reaches Schöneweide at 11.
const early = trip([leg("BIKE", 0, 1, "START", "Treptow"), train("S8", 1, 8, "Treptow", "Baumschulenweg", ["Plänterwald"]), leg("BIKE", 8, 19, "Baumschulenweg", "END")]);
// From the Least cycling search: the same S8 to Schöneweide, then a tram.
const sameTrainOn = trip(
  [
    leg("BIKE", 0, 1, "START", "Treptow"),
    train("S8", 1, 11, "Treptow", "Schöneweide", ["Plänterwald", "Baumschulenweg"]),
    leg("WALK", 11, 13, "Schöneweide", "Tram stop"),
    leg("TRANSIT", 14, 17, "Tram stop", "Near END", { lineName: "37", transitMode: "TRAM", stops: [] }),
    leg("BIKE", 17, 18, "Near END", "END"),
  ],
  1,
);
// A later S9 to Schöneweide, then 7 min of riding from there.
const s9 = trip([leg("BIKE", 5, 6, "START", "Treptow"), train("S9", 6, 16, "Treptow", "Schöneweide", ["Plänterwald", "Baumschulenweg"]), leg("BIKE", 16, 23, "Schöneweide", "END", { distanceM: 1600 })]);

test("stays on the same train to a later stop when that arrives no later and rides at least 2 min less", () => {
  const [swapped] = withLaterStops([early], [early, sameTrainOn, s9]);
  assert.equal(lines(swapped), "BIKE1 S8>Schöneweide BIKE7");
  // The ride from Schöneweide starts when the S8 gets there.
  assert.equal(swapped.legs[2].startTime, iso(11));
  assert.equal(swapped.endTime, iso(18));
  assert.equal(swapped.durationSec, 18 * 60);
  assert.equal(swapped.legs[2].distanceM, 1600);
  assert.equal(swapped.transfers, 0);
});

test("keeps the earlier stop when the later one arrives more than 1 min later, or saves under 2 min of riding", () => {
  // The ride from Schöneweide 9 min: arrives 20, a minute after 19, and saves 2 min: swapped.
  const ride9 = { ...s9, legs: [...s9.legs.slice(0, 2), leg("BIKE", 16, 25, "Schöneweide", "END")], endTime: iso(25) };
  assert.equal(lines(withLaterStops([early], [early, sameTrainOn, ride9])[0]), "BIKE1 S8>Schöneweide BIKE9");
  // 10 min: arrives 21, two minutes later, and saves only 1 min: as it was, nothing added.
  const ride10 = { ...s9, legs: [...s9.legs.slice(0, 2), leg("BIKE", 16, 26, "Schöneweide", "END")], endTime: iso(26) };
  assert.deepEqual(withLaterStops([early], [early, sameTrainOn, ride10]).map(lines), [lines(early)]);
});

test("a later stop arriving up to 5 min later is added after the option when it saves riding worth the wait", () => {
  // As Transitous gave it: the S8 reaches Schöneweide 6 min after Baumschulenweg, so staying on
  // arrives 2 min later (21 against 19) and rides 4 min less (7 against 11).
  const slowOn = {
    ...sameTrainOn,
    legs: sameTrainOn.legs.map((l) => (l.lineName === "S8" ? { ...l, endTime: iso(14), durationSec: 13 * 60 } : l)),
  };
  const both = withLaterStops([early], [early, slowOn, s9]);
  assert.deepEqual(both.map(lines), [lines(early), "BIKE1 S8>Schöneweide BIKE7"]);
  assert.equal(both[1].endTime, iso(21));
  // 6 min later: too late, nothing added.
  const slower = { ...slowOn, legs: slowOn.legs.map((l) => (l.lineName === "S8" ? { ...l, endTime: iso(18) } : l)) };
  assert.deepEqual(withLaterStops([early], [early, slower, s9]).map(lines), [lines(early)]);
  // 4 min later for 2 min less riding: not worth it.
  const ride9 = trip([leg("BIKE", 5, 6, "START", "Treptow"), train("S9", 6, 16, "Treptow", "Schöneweide", []), leg("BIKE", 16, 25, "Schöneweide", "END")]);
  assert.deepEqual(withLaterStops([early], [early, slowOn, ride9]).map(lines), [lines(early)]);
});

test("never another train: a different line, departure or boarding stop is not the same train", () => {
  const otherTrip = { ...sameTrainOn, legs: sameTrainOn.legs.map((l) => (l.lineName === "S8" ? { ...l, startTime: iso(2) } : l)) };
  assert.equal(lines(withLaterStops([early], [early, otherTrip, s9])[0]), lines(early));
  const otherLine = { ...sameTrainOn, legs: sameTrainOn.legs.map((l) => (l.lineName === "S8" ? { ...l, lineName: "S85" } : l)) };
  assert.equal(lines(withLaterStops([early], [early, otherLine, s9])[0]), lines(early));
  // Nothing found to ride from the later stop: as it was.
  assert.equal(lines(withLaterStops([early], [early, sameTrainOn])[0]), lines(early));
});

test("never a second copy of an option Transitous already gave: the same train, stop and ride", () => {
  // Transitous itself also answered the S8 to Schöneweide with the 7 min ride.
  const slowOn = {
    ...sameTrainOn,
    legs: sameTrainOn.legs.map((l) => (l.lineName === "S8" ? { ...l, endTime: iso(14), durationSec: 13 * 60 } : l)),
  };
  const given = withLaterStops([early], [early, slowOn, s9])[1];
  const result = withLaterStops([early, given], [early, given, slowOn, s9]);
  assert.deepEqual(result.map(lines), [lines(early), "BIKE1 S8>Schöneweide BIKE7"]);
});

test("a cancelled extension cannot replace the only running train", () => {
  const cancelled = { ...sameTrainOn, legs: sameTrainOn.legs.map(l => l.lineName === "S8" ? { ...l, cancelled: true } : l) };
  assert.deepEqual(withLaterStops([early], [cancelled, s9]), [early]);
});

test("staying on must meet the requested arrival deadline", () => {
  const further = { ...sameTrainOn, legs: sameTrainOn.legs.map(l => l.lineName === "S8" ? { ...l, endTime: iso(13) } : l) };
  assert.deepEqual(withLaterStops([early], [further, s9], Date.parse(iso(19))), [early]);
  assert.equal(withLaterStops([early], [further, s9], Date.parse(iso(20)))[0].endTime, iso(20));
});
