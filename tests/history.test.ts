// Trip history: the distance ridden from the GPS, trains by the route, which trips are
// kept, and the week's and month's totals. All places and trips here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import {
  addRecord,
  finishLog,
  formatKm,
  formatMinutes,
  logFix,
  monthStart,
  parseHistory,
  startLog,
  totalsSince,
  weekStart,
  type LogFix,
  type TripLog,
  type TripRecord,
} from "../lib/history";

// Going east along one line of latitude: about 68 m per 0.001° of longitude.
const LAT = 52.5;
const at = (lon: number, dLat = 0): LonLat => [lon, LAT + dLat];
const T0 = Date.parse("2026-11-18T08:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();

function leg(mode: Leg["mode"], fromLon: number, toLon: number, startMin: number, endMin: number, lineName?: string): Leg {
  const place = (lon: number) => ({ name: `Place ${lon}`, lat: LAT, lon });
  return {
    mode,
    ...(lineName ? { lineName, transitMode: "SUBURBAN" } : {}),
    from: place(fromLon),
    to: place(toLon),
    startTime: iso(startMin),
    endTime: iso(endMin),
    durationSec: (endMin - startMin) * 60,
    geometry: [at(fromLon), at(toLon)],
    realTime: false,
  };
}

// Bike 13.00 → 13.02 (about 1.4 km), S1 to 13.10 (about 5.4 km, 10 min), bike to 13.11.
const ITINERARY: Itinerary = {
  startTime: iso(0),
  endTime: iso(25),
  durationSec: 1500,
  transfers: 0,
  legs: [leg("BIKE", 13.0, 13.02, 0, 6), leg("TRANSIT", 13.02, 13.1, 8, 18, "S1"), leg("BIKE", 13.1, 13.11, 18, 25)],
};

const fix = (lon: number, sec: number, legIndex: number, extra: Partial<LogFix> = {}): LogFix => ({
  at: at(lon),
  accuracyM: 8,
  ms: T0 + sec * 1000,
  legIndex,
  alongM: 0,
  ...extra,
});

function ride(log: TripLog, fixes: LogFix[]): TripLog {
  return fixes.reduce((l, f) => logFix(l, ITINERARY, f), log);
}

test("bike distance: the way actually moved, fix by fix", () => {
  // 20 fixes 0.001° apart (about 68 m) every 15 s: about 16 km/h.
  const fixes = Array.from({ length: 21 }, (_, i) => fix(13.0 + i * 0.001, i * 15, 0));
  const log = ride(startLog("Home", "Work", T0), fixes);
  assert.ok(Math.abs(log.bikeM - 1357) < 15, `bikeM ${log.bikeM}`);
});

test("bike distance: imprecise fixes, wandering while standing and GPS jumps don't count", () => {
  let log = ride(startLog("Home", "Work", T0), [fix(13.0, 0, 0)]);
  // Standing: the fix wanders a few metres for two minutes.
  for (let s = 5; s <= 120; s += 5) log = logFix(log, ITINERARY, fix(13.0 + (s % 2) * 0.00008, s, 0));
  assert.equal(log.bikeM, 0);
  // An imprecise fix 700 m away, then back.
  log = logFix(log, ITINERARY, fix(13.01, 125, 0, { accuracyM: 300 }));
  assert.equal(log.bikeM, 0);
  // A precise jump of 700 m in 5 s (500 km/h) moves the anchor without counting.
  log = logFix(log, ITINERARY, fix(13.01, 130, 0));
  assert.equal(log.bikeM, 0);
  // Riding on from there counts again.
  log = logFix(log, ITINERARY, fix(13.011, 145, 0));
  assert.ok(log.bikeM > 60 && log.bikeM < 75, `bikeM ${log.bikeM}`);
});

test("trains count by the route: the share ridden, then the whole leg once passed, never by GPS", () => {
  let log = ride(startLog("Home", "Work", T0), [fix(13.0, 0, 0), fix(13.02, 300, 0)]);
  const bikeBefore = log.bikeM;
  // On the train, halfway along: half its length and half its minutes.
  log = logFix(log, ITINERARY, fix(13.06, 780, 1, { alongM: 2710 }));
  assert.equal(log.bikeM, bikeBefore);
  assert.equal(log.lines.length, 1);
  assert.equal(log.lines[0].line, "S1");
  assert.ok(Math.abs(log.lines[0].m - 2710) < 10);
  assert.equal(log.lines[0].min, 5);
  // Off the train at the end: the whole leg, counted once.
  log = ride(log, [fix(13.1, 1100, 2), fix(13.105, 1160, 2)]);
  assert.equal(log.lines.length, 1);
  assert.ok(Math.abs(log.lines[0].m - 5420) < 30, `m ${log.lines[0].m}`);
  assert.equal(log.lines[0].min, 10);
  // The ride from the train station adds bike distance again, not the train's 5 km.
  assert.ok(log.bikeM - bikeBefore < 400, `bike ${log.bikeM - bikeBefore}`);
});

test("a train ridden with the app in the background counts whole; biking past its line doesn't", () => {
  const before = ride(startLog("Home", "Work", T0), [fix(13.0, 0, 0), fix(13.02, 300, 0)]);
  // No fix on the train: 5.4 km in 10 minutes since the last fix is too fast for a bike.
  const byTrain = logFix(before, ITINERARY, fix(13.1, 900, 2));
  assert.equal(byTrain.lines.length, 1);
  assert.equal(byTrain.bikeM, before.bikeM);
  // The same 5.4 km in 25 minutes (13 km/h): the rider rode instead.
  const byBike = logFix(before, ITINERARY, fix(13.1, 1800, 2));
  assert.equal(byBike.lines.length, 0);
  assert.ok(byBike.bikeM > before.bikeM + 5000);
});

test("which trips are kept: an arrival always, End only after 300 m by bike or 1 km by train", () => {
  const short = { ...startLog("Home", "Work", T0), bikeM: 120 };
  assert.equal(finishLog(short, T0 + 60_000, false, "a"), null);
  assert.ok(finishLog(short, T0 + 60_000, true, "a"));
  assert.ok(finishLog({ ...short, bikeM: 300 }, T0 + 60_000, false, "a"));
  assert.ok(finishLog({ ...short, lines: [{ key: "S1@x", line: "S1", m: 1000, min: 2 }] }, T0 + 60_000, false, "a"));
});

test("a finished trip: times, distances, lines and the time saved against no bike", () => {
  const log: TripLog = {
    ...startLog("Home", "Work", T0),
    bikeM: 2345.6,
    lines: [
      { key: "S1@a", line: "S1", m: 5400, min: 10 },
      { key: "U8@b", line: "U8", m: 1200, min: 3 },
    ],
    withoutBikeMin: 41,
  };
  const r = finishLog(log, T0 + 29 * 60_000, true, "id1")!;
  assert.equal(r.startedAt, iso(0));
  assert.equal(r.endedAt, iso(29));
  assert.equal(r.bikeM, 2346);
  assert.equal(r.transitM, 6600);
  assert.equal(r.transitMin, 13);
  assert.deepEqual(r.lines, ["S1", "U8"]);
  assert.equal(r.savedMin, 12);
  // Slower than without a bike: a plain negative number.
  assert.equal(finishLog({ ...log, withoutBikeMin: 25 }, T0 + 29 * 60_000, true, "x")!.savedMin, -4);
  // Unknown when the comparison failed, and for a trip ended halfway.
  assert.equal(finishLog({ ...log, withoutBikeMin: null }, T0 + 29 * 60_000, true, "x")!.savedMin, undefined);
  assert.equal(finishLog(log, T0 + 29 * 60_000, false, "x")!.savedMin, undefined);
});

const record = (id: string, startedAt: string, extra: Partial<TripRecord> = {}): TripRecord => ({
  id,
  from: "Home",
  to: "Work",
  startedAt,
  endedAt: startedAt,
  arrived: true,
  bikeM: 1000,
  transitM: 5000,
  transitMin: 10,
  lines: ["S1"],
  ...extra,
});

test("week and month start in local time: Monday 00:00 and the 1st", () => {
  const wed = new Date(2026, 10, 18, 15, 30).getTime();
  assert.equal(weekStart(wed), new Date(2026, 10, 16).getTime());
  // Sunday belongs to the week that started on Monday before it.
  assert.equal(weekStart(new Date(2026, 10, 22, 23, 0).getTime()), new Date(2026, 10, 16).getTime());
  assert.equal(monthStart(wed), new Date(2026, 10, 1).getTime());
});

test("totals add up the trips since a moment; time saved only over trips where it is known", () => {
  const records = [
    record("a", new Date(2026, 10, 18, 8).toISOString(), { savedMin: 12 }),
    record("b", new Date(2026, 10, 17, 18).toISOString(), { savedMin: -3 }),
    record("c", new Date(2026, 10, 17, 8).toISOString()),
    record("d", new Date(2026, 10, 10, 8).toISOString(), { savedMin: 20 }),
  ];
  const week = totalsSince(records, new Date(2026, 10, 16).getTime());
  assert.deepEqual(week, { trips: 3, bikeM: 3000, transitM: 15000, savedMin: 9, savedKnown: 2 });
  assert.equal(totalsSince(records, new Date(2026, 10, 1).getTime()).trips, 4);
});

test("history: newest first, damaged entries dropped, at most 500 kept", () => {
  let list: TripRecord[] = [];
  list = addRecord(list, record("old", iso(0)));
  list = addRecord(list, record("new", iso(60)));
  assert.deepEqual(
    list.map((r) => r.id),
    ["new", "old"],
  );
  const parsed = parseHistory([record("ok", iso(0)), { id: "bad" }, null, record("nan", iso(0), { bikeM: NaN })]);
  assert.deepEqual(
    parsed.map((r) => r.id),
    ["ok"],
  );
  for (let i = 0; i < 510; i++) list = addRecord(list, record(`r${i}`, iso(100 + i)));
  assert.equal(list.length, 500);
  assert.equal(list[0].id, "r509");
});

test("formats: kilometres and minutes, a cost as plain as a saving", () => {
  assert.equal(formatKm(850), "850 m");
  assert.equal(formatKm(4230), "4.2 km");
  assert.equal(formatMinutes(12), "12 min");
  assert.equal(formatMinutes(65), "1 h 5 min");
  assert.equal(formatMinutes(-3), "−3 min");
});
