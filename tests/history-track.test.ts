// The trace of a trip in the history: built from the counted GPS fixes and the trains'
// planned lines, simplified, kept only for the newest trips, and given up first when the
// browser's storage is full. All places and trips here are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import { lineUpTo, simplify, type LonLat } from "../lib/geo";
import { lineStyle } from "../lib/line-colors";
import {
  addRecord,
  finishLog,
  finishTrack,
  logFix,
  MAX_TRACKS,
  parseHistory,
  startLog,
  storeHistory,
  TRACK_MAX_POINTS,
  type LogFix,
  type TripRecord,
} from "../lib/history";

const LAT = 52.5;
const at = (lon: number, dLat = 0): LonLat => [lon, LAT + dLat];
const T0 = Date.parse("2026-11-19T08:00:00Z");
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
    geometry: [at(fromLon), at((fromLon + toLon) / 2, 0.002), at(toLon)],
    realTime: false,
  };
}

// Bike 13.00 → 13.02, S1 to 13.10, bike to 13.11.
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

test("simplify: points on a straight street go, a corner stays, ends always stay", () => {
  const straight = Array.from({ length: 50 }, (_, i) => at(13 + i * 0.0002, (i % 2) * 0.00002));
  assert.equal(simplify(straight, 10).length, 2);
  const corner = [at(13.0), at(13.001), at(13.002), at(13.002, 0.001), at(13.002, 0.002)];
  assert.deepEqual(simplify(corner, 10), [at(13.0), at(13.002), at(13.002, 0.002)]);
  assert.deepEqual(simplify([at(13)], 10), [at(13)]);
  // The first 340 m of a line about 680 m long ends halfway.
  const half = lineUpTo([at(13.0), at(13.01)], 340);
  assert.ok(Math.abs(half[1][0] - 13.005) < 0.0001);
});

test("the trace: bike pieces from the counted fixes, the train along its line, cut where the rider got off", () => {
  let log = startLog("Home", "Work", T0);
  // Riding the first leg; one imprecise fix and one jump don't make the trace.
  log = logFix(log, ITINERARY, fix(13.0, 0, 0));
  log = logFix(log, ITINERARY, fix(13.005, 60, 0));
  log = logFix(log, ITINERARY, fix(13.0055, 70, 0, { accuracyM: 120 }));
  log = logFix(log, ITINERARY, fix(13.01, 120, 0));
  // On the S1, two thirds of the way, then ended by hand.
  log = logFix(log, ITINERARY, fix(13.05, 700, 1, { alongM: 0 }));
  const length = 5600;
  log = logFix(log, ITINERARY, fix(13.07, 900, 1, { alongM: (2 / 3) * length }));
  assert.deepEqual(
    log.track?.map((p) => p.kind),
    ["bike", "train"],
  );
  assert.deepEqual(log.track?.[0].points, [at(13.0), at(13.005), at(13.01)]);
  const record = finishLog(log, T0 + 1000_000, false, "t1")!;
  const [bike, train] = record.track!;
  assert.equal(bike.kind, "bike");
  assert.equal(train.kind === "train" && train.line, "S1");
  assert.equal(train.kind === "train" && train.color, lineStyle(ITINERARY.legs[1]).bg);
  // Cut at what the S1 counted, short of its end at 13.10.
  assert.ok(train.points.at(-1)![0] < 13.09);
});

test("a long, noisy ride keeps at most 300 points, about a metre each", () => {
  const points = Array.from({ length: 3000 }, (_, i): LonLat => [13 + i * 0.0001 + Math.sin(i) * 0.0003, LAT + Math.cos(i / 7) * 0.003]);
  const track = finishTrack([{ kind: "bike", points }], []);
  const n = track.reduce((sum, p) => sum + p.points.length, 0);
  assert.ok(n <= TRACK_MAX_POINTS && n > 50, String(n));
  const round5 = (x: number) => Math.round(x * 1e5) / 1e5;
  assert.ok(track[0].points.every(([lon, lat]) => lon === round5(lon) && lat === round5(lat)));
});

test("a trace in more pieces than can fit (a GPS that jumped a lot) still finishes, at two points a piece", () => {
  // Each jump starts a new piece; 200 of them can't go under 400 points, and End must not hang on it.
  const pieces = Array.from({ length: 200 }, (_, i) => ({
    kind: "bike" as const,
    points: [at(13 + i * 0.001), at(13 + i * 0.001 + 0.0002, 0.0001), at(13 + i * 0.001 + 0.0004)],
  }));
  const track = finishTrack(pieces, []);
  assert.equal(track.length, 200);
  assert.ok(track.every((part) => part.points.length === 2));
});

const record = (i: number, withTrack = true): TripRecord => ({
  id: `t${i}`,
  from: "Home",
  to: "Work",
  startedAt: new Date(T0 - i * 3600_000).toISOString(),
  endedAt: new Date(T0 - i * 3600_000 + 1200_000).toISOString(),
  arrived: true,
  bikeM: 3000,
  transitM: 0,
  transitMin: 0,
  lines: [],
  ...(withTrack
    ? {
        track: [
          {
            kind: "bike" as const,
            points: [at(13.0), at(13.01, 0.001), at(13.02)],
          },
        ],
      }
    : {}),
});

test("only the newest 100 trips keep their trace; older ones keep their numbers", () => {
  let records: TripRecord[] = [];
  for (let i = 104; i >= 0; i--) records = addRecord(records, record(i));
  assert.equal(records.length, 105);
  assert.equal(records.filter((r) => r.track).length, MAX_TRACKS);
  assert.ok(records.slice(0, MAX_TRACKS).every((r) => r.track));
  assert.equal(records.at(-1)!.track, undefined);
  assert.equal(records.at(-1)!.bikeM, 3000);
});

test("storage full: the oldest traces go first, the trips stay", () => {
  const written: string[] = [];
  const records = [record(0), record(1), record(2), record(3), record(4)];
  // A browser with room for all five trips but not all five traces: two must go.
  const room = JSON.stringify(records).length - 120;
  const small = {
    setItem: (_key: string, value: string) => {
      if (value.length > room) throw new DOMException("full", "QuotaExceededError");
      written.push(value);
    },
    removeItem: () => {},
  };
  const kept = storeHistory(records, small);
  assert.equal(kept.length, 5);
  assert.deepEqual(
    kept.map((r) => Boolean(r.track)),
    [true, true, true, false, false],
  );
  assert.equal(parseHistory(JSON.parse(written.at(-1)!)).length, 5);
  // Blocked storage: nothing written, nothing lost from the list on screen.
  const blocked = {
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {},
  };
  assert.equal(storeHistory(records, blocked), records);
});

test("an older trip without a trace still reads; a damaged piece of a trace is dropped", () => {
  const old = { ...record(0, false) };
  const [read] = parseHistory([old]);
  assert.equal(read.track, undefined);
  assert.equal(read.bikeM, 3000);
  const damaged = {
    ...record(1),
    track: [
      { kind: "bike", points: [[13, 52.5]] },
      { kind: "train", line: "S1", color: "red", points: [at(13), at(13.1)] },
      { kind: "boat", points: [at(13), at(13.1)] },
    ],
  };
  const [mended] = parseHistory([damaged]);
  assert.deepEqual(mended.track, [{ kind: "train", line: "S1", color: "#6b7280", points: [at(13), at(13.1)] }]);
});
