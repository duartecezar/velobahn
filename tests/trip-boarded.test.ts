// The owner's ride of 2026-11-28 replayed on public stations: the plan was the S9 from
// S Baumschulenweg to S Adlershof; the rider took the S8 to Grünau three minutes earlier, which
// stops there too, and the banner kept the S9. The trains are the BVG's real answer for the same
// stations on Friday 2026-12-04 (the same timetable pattern); the bike legs are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import { cumulativeDistances, type LonLat } from "../lib/geo";
import { otherTrainsOf, type BvgJourney } from "../lib/other-trains";
import { buildTrack, estimateArrival, locate, movedOffOnTrain, tripMoment, type Progress } from "../lib/trip";
import { boardedTrain, cancelledWarning, otherTrainBoarded, isOurTrain, trainTaken } from "../lib/trip-trains";

const recorded = JSON.parse(readFileSync(new URL("./data/journeys-baumschulenweg-adlershof.json", import.meta.url), "utf8")) as {
  journeys: BvgJourney[];
};
const trains = otherTrainsOf(recorded.journeys);
const clock = (hhmmss: string) => Date.parse(`2026-12-04T${hhmmss}+01:00`);
const iso = (hhmmss: string) => new Date(clock(hhmmss)).toISOString();

// The stations, west to east along the line.
const BAUMSCHULENWEG: LonLat = [13.489501, 52.467582];
const SCHOENEWEIDE: LonLat = [13.510149, 52.45461];
const JOHANNISTHAL: LonLat = [13.524028, 52.446691];
const ADLERSHOF: LonLat = [13.54055, 52.435104];
const line = [BAUMSCHULENWEG, SCHOENEWEIDE, JOHANNISTHAL, ADLERSHOF];
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });

const s9: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S9",
  headsign: "Flughafen BER",
  from: station("S Baumschulenweg", BAUMSCHULENWEG),
  to: station("S Adlershof", ADLERSHOF),
  startTime: iso("10:01:00"),
  endTime: iso("10:08:00"),
  durationSec: 7 * 60,
  geometry: line,
  stops: [
    { ...station("S Schöneweide", SCHOENEWEIDE), departure: iso("10:04:00") },
    { ...station("S Johannisthal", JOHANNISTHAL), departure: iso("10:06:00") },
  ],
  realTime: true,
};
const bike = (from: LonLat, to: LonLat, start: string, end: string): Leg => ({
  mode: "BIKE",
  from: station("Somewhere", from),
  to: station("Elsewhere", to),
  startTime: iso(start),
  endTime: iso(end),
  durationSec: (clock(end) - clock(start)) / 1000,
  geometry: [from, to],
  realTime: false,
});
// Ten minutes of riding from 2 km west, and five from Adlershof to somewhere 1 km east.
const WEST: LonLat = [13.46, 52.4676];
const EAST: LonLat = [13.555, 52.4351];
const itinerary: Itinerary = {
  startTime: iso("09:47:00"),
  endTime: iso("10:13:00"),
  durationSec: 26 * 60,
  transfers: 0,
  legs: [bike(WEST, BAUMSCHULENWEG, "09:47:00", "09:57:00"), s9, bike(ADLERSHOF, EAST, "10:08:00", "10:13:00")],
};
const track = buildTrack(itinerary);
const lengthM = track.legs[1].lengthM;
const cumulative = cumulativeDistances(line);

/** The point `m` metres along the line from S Baumschulenweg. */
function onLine(m: number): LonLat {
  const i = Math.max(1, cumulative.findIndex((c) => c >= m));
  const [a, b] = [line[i - 1], line[i]];
  const f = (m - cumulative[i - 1]) / (cumulative[i] - cumulative[i - 1]);
  return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])];
}

/**
 * The S8 with the rider on it: standing 200 m along the platform (the far end, where the bike
 * carriage stops) until 09:58, then speeding up to 20 m/s; a minute at S Schöneweide.
 */
function s8At(ms: number): { m: number; speedMps: number } {
  const t = (ms - clock("09:58:00")) / 1000;
  if (t <= 0) return { m: 200, speedMps: 0 };
  if (t <= 25) return { m: 200 + 0.4 * t * t, speedMps: 0.8 * t };
  const toSchoeneweide = cumulative[1] - 450;
  const arrive = 25 + toSchoeneweide / 20;
  if (t <= arrive) return { m: 450 + (t - 25) * 20, speedMps: 20 };
  if (ms <= clock("10:01:00")) return { m: cumulative[1], speedMps: 0 };
  return { m: Math.min(lengthM, cumulative[1] + ((ms - clock("10:01:00")) / 1000) * 16), speedMps: 16 };
}

/** Fixes every 5 s from `from` to `to`, as TripPanel takes them: where the rider is, and when they moved off. */
function ride(from: string, to: string, gpsFrom = from) {
  let legIndex = 0;
  // The last fix before: on the bike, about 650 m before the station.
  let before: Progress | null = locate(track, [13.48, 52.4676], 0, 4, 15);
  let movedAt: number | undefined;
  let last = before;
  for (let ms = clock(gpsFrom); ms <= clock(to); ms += 5000) {
    const { m, speedMps } = s8At(ms);
    const p = locate(track, onLine(m), legIndex, speedMps, 15);
    legIndex = p.legIndex;
    if (movedAt === undefined && movedOffOnTrain(track, before, p, speedMps)) movedAt = ms;
    before = p;
    last = p;
  }
  return { movedAt, last };
}

test("the BVG's list has both trains to S Adlershof, the planned S9 and the S8 three minutes earlier", () => {
  const s8 = trains.find((t) => t.line === "S8")!;
  assert.equal(s8.time, "2026-12-04T09:58:00+01:00");
  assert.equal(s8.arrival, "2026-12-04T10:06:00+01:00");
  assert.equal(trains.filter((t) => isOurTrain(s9, t)).length, 1);
  assert.ok(!isOurTrain(s9, s8));
});

test("the S8 boarded from the far end of the platform: moving off is seen past the station, and the S8 is the one", () => {
  const { movedAt, last } = ride("09:56:00", "10:02:00");
  // From 200 m along, a fix at 150 m from the stop no longer had to come first (it never did).
  assert.ok(movedAt !== undefined, "moving off was seen");
  assert.ok(movedAt > clock("09:58:00") && movedAt < clock("09:59:00"));
  const boarded = boardedTrain(s9, trains, movedAt);
  assert.equal(boarded?.line, "S8");

  // At 10:02, between S Schöneweide and S Johannisthal, as in the owner's screenshot.
  const now = clock("10:02:00");
  const moment = tripMoment(track, last, now, { fresh: true, speedMps: 16 });
  assert.equal(moment.kind, "on-train");
  assert.equal(moment.kind === "on-train" && moment.stopsLeft, 2);
  // The trip follows the S8's arrival at 10:06, then the ride after it.
  const arrival = estimateArrival(track, last, now, { fresh: true, speedMps: 16 }, Date.parse(boarded!.arrival!));
  assert.equal(arrival.atMs, clock("10:06:00") + 5 * 60_000);
});

test("moving off seen late, 70 s after the S8 left and 110 s before the S9: still the S8", () => {
  // Before 0.3.13 anything within 2 min of the S9's departure kept the S9.
  assert.equal(boardedTrain(s9, trains, clock("09:59:10"))?.line, "S8");
  // The S9 itself, a little late: the plan stands.
  assert.equal(boardedTrain(s9, trains, clock("10:01:40")), null);
});

test("no fix on the platform at all: on the line at 09:59, before the S9 has left, the rider is on the S8", () => {
  // The phone slept from the bike leg until the train was well under way.
  const { movedAt, last } = ride("09:56:00", "09:59:30", "09:59:30");
  assert.equal(movedAt, undefined);
  assert.equal(last.legIndex, 1);
  const boarded = otherTrainBoarded(s9, trains, clock("09:59:30"), { alongM: last.alongM, lengthM, stationM: 400 });
  assert.equal(boarded?.line, "S8");
  // Once the S9 has left, where the rider is says nothing for sure: the trip keeps what it knew.
  assert.equal(otherTrainBoarded(s9, trains, clock("10:02:00"), { alongM: last.alongM, lengthM, stationM: 400 }), null);
});

test("the S9 cancelled and the S85 boarded instead: no red warning and no New route on board", () => {
  // As the BVG lists a cancelled train: no arrival.
  const withCancelled = trains.map((t) => (isOurTrain(s9, t) ? { ...t, cancelled: true, arrival: undefined } : t));
  const s85 = withCancelled.find((t) => t.line === "S85")!;
  assert.equal(s85.time, "2026-12-04T10:08:00+01:00");
  // On the platform, 200 m along, until the S85 leaves at 10:08; then 15 m/s along the line.
  let before: Progress | null = locate(track, onLine(200), 0, 0, 10);
  let legIndex = before.legIndex;
  let movedAt: number | undefined;
  for (let ms = clock("10:07:00"); ms <= clock("10:09:00"); ms += 5000) {
    const t = (ms - clock("10:08:00")) / 1000;
    const speed = t <= 0 ? 0 : 15;
    const p = locate(track, onLine(t <= 0 ? 200 : 200 + 15 * t), legIndex, speed, 10);
    legIndex = p.legIndex;
    // Still on the platform: the warning stands, with the train to take instead.
    if (movedAt === undefined) assert.equal(cancelledWarning(true, undefined, null), true);
    if (movedAt === undefined && movedOffOnTrain(track, before, p, speed)) movedAt = ms;
    before = p;
  }
  assert.ok(movedAt !== undefined);
  const boarded = trainTaken(s9, withCancelled, movedAt, clock("10:09:00"), null);
  assert.equal(boarded?.line, "S85");
  // Left on a train: the warning, and its New route, are gone; the banner is the S85's.
  assert.equal(cancelledWarning(true, movedAt, boarded), false);
  // Found on a train by position only, the same.
  assert.equal(cancelledWarning(true, undefined, boarded), false);
  assert.equal(cancelledWarning(false, undefined, null), false);
});
