// Pausing a trip and the "Taking a break?" question (owner, 2026-11-29: a stop to shop mid-trip
// kept the trip counting). A made-up route and made-up trains.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg, OtherTrain } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { finishLog, logFix, movingMin, pausedSoFar, pauseLog, resumeLog, startLog, type LogFix, type TripLog } from "../lib/history";
import { buildTrack, estimateArrival, hasArrived, locate, rerouteDue } from "../lib/trip";
import {
  breakQuestion,
  KEEP_GOING_MS,
  mayBeOnBreak,
  movingMs,
  pausedText,
  rerouteOnResume,
  stoppedAfter,
  stoppedForMs,
  trainAhead,
  tripNowMs,
  WATCH_START,
  watchFix,
  type Stopped,
  type TripClock,
  type Watch,
} from "../lib/trip-pause";
import { tripsCsv } from "../lib/trips-csv";

// Going east along one line of latitude, about 68 m per 0.001° of longitude: 10 min by bike to
// the station, the S42 at minute 12 for 12 min, then 10 min by bike. 34 min planned.
const LAT = 52.5;
const at = (lon: number, dLat = 0): LonLat => [lon, LAT + dLat];
const T0 = Date.parse("2026-11-20T09:00:00Z");
const iso = (m: number) => new Date(T0 + m * 60_000).toISOString();
const min = (m: number) => T0 + m * 60_000;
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
const clockOf = (log: TripLog): TripClock => ({
  startedAt: log.startedAt,
  plannedMs: itinerary.durationSec * 1000,
  ...(log.pausedMs ? { pausedMs: log.pausedMs } : {}),
  ...(log.pausedAt !== undefined ? { pausedAt: log.pausedAt } : {}),
});
const fix = (lon: number, ms: number, legIndex = 0, extra: Partial<LogFix> = {}): LogFix => ({
  at: at(lon),
  accuracyM: 8,
  ms,
  legIndex,
  alongM: 0,
  ...extra,
});
/** As TripPanel takes a fix, for what it watches. */
function watched(watch: Watch, lon: number, ms: number, paused: boolean, dLat = 0, there: boolean | null = null): Watch {
  const p = locate(track, at(lon, dLat), 0, 4, 8);
  return watchFix(watch, { paused, track, progress: p, at: at(lon, dLat), accuracyM: 8, speedMps: 4, there, nowMs: ms });
}
const ROUTES = { lastAt: 0, inFlight: false, noneLeft: false };

test("paused at minute 10 and the page loaded again: still paused, counting from the pause", () => {
  const log = pauseLog(startLog("Office", "Home", min(0)), min(10));
  // The saved trip (bike.trip) as JSON: the pause is part of its log.
  const reloaded = JSON.parse(JSON.stringify({ itinerary, log })) as { log: TripLog };
  assert.equal(reloaded.log.pausedAt, min(10));
  assert.equal(pausedText(reloaded.log.pausedAt!, min(10.5)), "Paused");
  assert.equal(pausedText(reloaded.log.pausedAt!, min(22)), "Paused · 12 min");
  assert.equal(pausedSoFar(reloaded.log, min(22)), 12 * 60_000);
  // Pausing again changes nothing; Resume adds the pause up, and a second pause adds to it.
  assert.equal(pauseLog(reloaded.log, min(15)), reloaded.log);
  const resumed = resumeLog(reloaded.log, min(22));
  assert.equal(resumed.pausedAt, undefined);
  assert.equal(resumed.pausedMs, 12 * 60_000);
  assert.equal(resumeLog(resumed, min(23)), resumed);
  assert.equal(pausedSoFar(pauseLog(resumed, min(30)), min(35)), 17 * 60_000);
});

test("nothing counts while paused: the clock, the distance, leaving the route, arriving", () => {
  let log = startLog("Office", "Home", min(0));
  for (let s = 0; s <= 120; s += 10) log = logFix(log, itinerary, fix(13.0 + s * 0.00006, min(0) + s * 1000));
  const ridden = log.bikeM;
  assert.ok(ridden > 400, `${ridden} m`);
  log = pauseLog(log, min(2));
  // 500 m away while paused (to the shop and back out another door), then Resume and ride on.
  log = resumeLog(log, min(20));
  log = logFix(log, itinerary, fix(13.0072 + 0.0073, min(20)));
  assert.equal(log.bikeM, ridden, "the way moved while paused is not ridden");
  log = logFix(log, itinerary, fix(13.0072 + 0.0073 + 0.0006, min(20) + 10_000));
  assert.ok(log.bikeM > ridden + 30 && log.bikeM < ridden + 50, `${log.bikeM - ridden} m after Resume`);
  // A new piece of the trace starts after the pause.
  assert.equal(log.track?.filter((p) => p.kind === "bike").length, 2);

  // The clock and the arrival estimate stop at the start of the pause.
  const clock: TripClock = { startedAt: min(0), plannedMs: 34 * 60_000, pausedAt: min(2) };
  const p = locate(track, at(13.0072), 0, 0, 8);
  const gps = { fresh: true, speedMps: 0 };
  const left = (nowMs: number) => estimateArrival(track, p, tripNowMs(clock, nowMs), gps).atMs - tripNowMs(clock, nowMs);
  assert.equal(left(min(2)), left(min(20)));
  assert.equal(movingMs(clock, min(20)), 2 * 60_000);

  // 300 m off the route for a minute while paused: no new route. At the destination: no arrival.
  let watch = WATCH_START;
  for (let s = 0; s <= 60; s += 5) watch = watched(watch, 13.01, min(5) + s * 1000, true, 0.0027);
  assert.equal(rerouteDue(watch.offRoute, ROUTES, min(6)), false);
  for (let s = 0; s <= 60; s += 5) watch = watched(watch, 13.15, min(7) + s * 1000, true, 0, true);
  assert.equal(hasArrived(watch.atDestinationSince, min(8)), false);
  // After Resume the usual rule: far off for 5 s.
  watch = WATCH_START;
  for (let s = 0; s <= 5; s += 1) watch = watched(watch, 13.01, min(9) + s * 1000, false, 0.0027);
  assert.equal(rerouteDue(watch.offRoute, ROUTES, min(9) + 5000), true);
});

test("a finished trip's duration leaves the pause out, in History and in the CSV", () => {
  let log = startLog("Office", "Home", min(0));
  log = logFix(log, itinerary, fix(13.0, min(0)));
  log = logFix(log, itinerary, fix(13.006, min(2)));
  log = resumeLog(pauseLog(log, min(10)), min(35));
  // Ended by hand while paused again: that pause counts too.
  log = pauseLog(log, min(50));
  const record = finishLog(log, min(55), false, "a")!;
  assert.equal(record.pausedMin, 30);
  assert.equal(movingMin(record), 25);
  const csv = tripsCsv([record], { period: "all", workOnly: false, nowMs: min(60) })!;
  const [header, row] = csv.text.replace(/^﻿/, "").split("\r\n");
  const duration = header.split(",").indexOf("Duration (min)");
  assert.equal(row.split(",")[duration], "25");
  // Never paused: no field at all, and old records read as before.
  const plain = finishLog(logFix(logFix(startLog("Office", "Home", min(0)), itinerary, fix(13.0, min(0))), itinerary, fix(13.006, min(2))), min(20), false, "b")!;
  assert.equal("pausedMin" in plain, false);
  assert.equal(movingMin(plain), 20);
});

test("stopped for 5 minutes on a bike leg, within 40 m: asked; at the station waiting for the train, not", () => {
  let stopped: Stopped | null = null;
  // Riding, then standing in front of a shop, the GPS wandering by up to 30 m.
  for (let s = 0; s <= 60; s += 5) stopped = stoppedAfter(stopped, at(13.005 + s * 0.00006), 8, min(0) + s * 1000);
  const standingFrom = min(1);
  for (let s = 0; s <= 360; s += 5) stopped = stoppedAfter(stopped, at(13.0086, (s % 20) * 0.0000135), 8, standingFrom + s * 1000);
  // An imprecise fix far off says nothing.
  stopped = stoppedAfter(stopped, at(13.02), 120, standingFrom + 361_000);
  const clock: TripClock = { startedAt: min(0), plannedMs: 34 * 60_000 };
  const ask = (nowMs: number, onBikeLeg = true, quietUntilMs = 0) =>
    breakQuestion({ clock, nowMs, stoppedMs: stoppedForMs(stopped, nowMs, 0), onBikeLeg, quietUntilMs });
  assert.equal(ask(standingFrom + 4.9 * 60_000), null);
  assert.equal(ask(standingFrom + 5 * 60_000), "stopped");
  // Keep going: quiet for 15 min, then asked again while still there.
  const kept = standingFrom + 5 * 60_000;
  assert.equal(ask(kept + 14 * 60_000, true, kept + KEEP_GOING_MS), null);
  assert.equal(ask(kept + 15 * 60_000, true, kept + KEEP_GOING_MS), "stopped");
  // Riding on starts again.
  assert.equal(stoppedAfter(stopped, at(13.0095), 8, kept)!.sinceMs, kept);

  // Waiting at the station: never the bike-leg question.
  const atStation = locate(track, at(13.0295), 0, 0, 8);
  assert.equal(mayBeOnBreak(track, atStation), false);
  assert.equal(mayBeOnBreak(track, locate(track, at(13.01), 0, 0, 8)), true);
  assert.equal(mayBeOnBreak(track, locate(track, at(13.13), 2, 0, 8)), true);
  // Nor while paused.
  assert.equal(breakQuestion({ clock: { ...clock, pausedAt: min(2) }, nowMs: min(20), stoppedMs: 20 * 60_000, onBikeLeg: true, quietUntilMs: 0 }), null);
});

test("back after a long time in the background: standing still counts only from a fix since", () => {
  const stopped: Stopped = { at: at(13.01), sinceMs: min(0), lastMs: min(1) };
  // A phone lying still, sending no fixes while the page is shown: the time runs on.
  assert.equal(stoppedForMs(stopped, min(6), 0), 6 * 60_000);
  // Hidden from minute 1 to 13 (locked, riding on): nothing until a fix comes.
  assert.equal(stoppedForMs(stopped, min(13), min(13)), 0);
  // The first fix there, still within 40 m: asked at once.
  const still = stoppedAfter(stopped, at(13.0103), 8, min(13) + 2000);
  assert.equal(stoppedForMs(still, min(13) + 2000, min(13)), 13 * 60_000 + 2000);
  // Rode on instead: nothing.
  const moved = stoppedAfter(stopped, at(13.05), 8, min(13) + 2000);
  assert.equal(stoppedForMs(moved, min(13) + 2000, min(13)), 0);
});

test("running 15 minutes and half again as long as planned: asked, the pauses left out", () => {
  const long = (plannedMin: number, nowMin: number, pausedMs = 0) =>
    breakQuestion({
      clock: { startedAt: min(0), plannedMs: plannedMin * 60_000, ...(pausedMs ? { pausedMs } : {}) },
      nowMs: min(nowMin),
      stoppedMs: 0,
      onBikeLeg: false,
      quietUntilMs: 0,
    });
  // Planned 34 min: from 51 min.
  assert.equal(long(34, 50.9), null);
  assert.equal(long(34, 51), "long");
  // Planned 6 min: at 9 min it is half again as long, but not 15 min yet.
  assert.equal(long(6, 14.9), null);
  assert.equal(long(6, 15), "long");
  // A 20-minute pause doesn't count.
  assert.equal(long(34, 60, 20 * 60_000), null);
  assert.equal(long(34, 71, 20 * 60_000), "long");
});

const train = (line: string, leavesMin: number, arrivesMin: number, extra: Partial<OtherTrain> = {}): OtherTrain => ({
  line,
  mode: "SUBURBAN",
  time: iso(leavesMin),
  scheduledTime: iso(leavesMin),
  arrival: iso(arrivesMin),
  cancelled: false,
  ...extra,
});

test("Resume after the train has gone: the next one to the same station if there is one, else a new route", () => {
  const p = locate(track, at(13.01), 0, 0, 8);
  const ahead = trainAhead(track, p)!;
  assert.equal(ahead, s42);
  // Ours still to come: nothing to do.
  const trains = [train("S42", 12, 24), train("S9", 22, 33), train("S42", 32, 44)];
  assert.equal(rerouteOnResume(ahead, trains, min(11), min(8)), false);
  // Paused until minute 20, 3 min from the station: the S9 at 22 rolls on, no new route.
  assert.equal(rerouteOnResume(ahead, trains, min(23), min(20)), false);
  // Until minute 33: nothing left in the list to the same station from minute 36, a new route.
  assert.equal(rerouteOnResume(ahead, trains, min(36), min(33)), true);
  // No list from the BVG: the train has gone by the timetable, a new route.
  assert.equal(rerouteOnResume(ahead, [], min(23), min(20)), true);
  // On the train already, or past the last one: nothing to take.
  assert.equal(trainAhead(track, locate(track, at(13.08), 1, 15, 8)), null);
  assert.equal(trainAhead(track, locate(track, at(13.13), 2, 4, 8)), null);
  assert.equal(rerouteOnResume(null, [], min(40), min(40)), false);
});


test("Resume reroutes when the only remaining train is a type left out", () => {
  const regional = train("RE2", 30, 40, { mode: "REGIONAL_RAIL" });
  assert.equal(rerouteOnResume(s42, [regional], min(25), min(20)), false);
  assert.equal(rerouteOnResume(s42, [regional], min(25), min(20), ["regional"]), true);
  assert.equal(rerouteOnResume(s42, [regional, train("S9", 32, 44)], min(25), min(20), ["regional"]), false);
});

test("trains while paused never count, through a reload: only the metres ridden before Pause and after Resume", () => {
  const legM = buildTrack(itinerary).legs[1].lengthM;
  const reload = (log: TripLog) => JSON.parse(JSON.stringify(log)) as TripLog;
  let log = startLog("Office", "Home", min(0));
  log = logFix(log, itinerary, fix(13.0, min(0)));
  log = logFix(log, itinerary, fix(13.03, min(10)));
  // On the S42, 1000 m along; paused there, the train goes on; the page is loaded again.
  log = logFix(log, itinerary, fix(13.045, min(13), 1, { alongM: 1000 }));
  log = reload(pauseLog(log, min(13)));
  log = reload(resumeLog(log, min(18)));
  assert.equal(log.afterPause, true);
  // The first fix after Resume, 4000 m along: 3000 m went by while paused.
  log = reload(logFix(log, itinerary, fix(13.09, min(18), 1, { alongM: 4000 })));
  assert.equal(log.afterPause, undefined);
  assert.equal(Math.round(log.pausedTrainM?.[`S42@${s42.startTime}`] ?? 0), 3000);
  log = logFix(log, itinerary, fix(13.1, min(20), 1, { alongM: 5000 }));
  const record = finishLog(log, min(30), true, "a")!;
  assert.ok(Math.abs(record.transitM - 2000) <= 1, `${record.transitM} m by train`);
  assert.equal(record.transitMin, Math.round((12 * record.transitM) / legM));
  assert.deepEqual(record.lines, ["S42"]);
});

test("a whole train taken while paused counts nothing; an imprecise first fix after Resume settles nothing", () => {
  let log = startLog("Office", "Home", min(0));
  log = logFix(log, itinerary, fix(13.0, min(0)));
  log = logFix(log, itinerary, fix(13.02, min(7)));
  log = resumeLog(pauseLog(log, min(7)), min(30));
  // After the train, on the last bike leg: first an imprecise fix, then a good one.
  log = logFix(log, itinerary, fix(13.125, min(30), 2, { accuracyM: 120 }));
  log = logFix(log, itinerary, fix(13.126, min(30.2), 2));
  assert.equal(log.afterPause, undefined);
  log = logFix(log, itinerary, fix(13.13, min(31), 2));
  const record = finishLog(log, min(32), true, "b")!;
  assert.equal(record.transitM, 0);
  assert.deepEqual(record.lines, []);
  assert.ok(record.bikeM > 1300 && record.bikeM < 1700, `${record.bikeM} m by bike`);
  // Never paused: as before.
  let plain = startLog("Office", "Home", min(0));
  plain = logFix(plain, itinerary, fix(13.03, min(10)));
  plain = logFix(plain, itinerary, fix(13.09, min(20), 1, { alongM: 4000 }));
  assert.equal("pausedTrainM" in plain, false);
  assert.equal(Math.round(finishLog(plain, min(30), true, "c")!.transitM), 4000);
});
