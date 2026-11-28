// Rolling on to the next train while the rider lets trains go (owner, 2026-11-28): at S Hackescher
// Markt the owner let the planned S7 and other trains go on purpose and boarded a later S3, which
// also reaches S Ostkreuz. The trains are the BVG's real answer for these public stations on Friday
// 2026-12-04 at 16:10; the S7's stop times and the bike legs are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Itinerary, Leg, OtherTrain } from "../lib/contract";
import { cumulativeDistances, type LonLat } from "../lib/geo";
import { otherTrainsOf, type BvgJourney } from "../lib/other-trains";
import {
  buildTrack,
  estimateArrival,
  locate,
  movedOffOnTrain,
  offRouteAfter,
  ON_ROUTE,
  rerouteDue,
  tripMoment,
  type OffRoute,
  type Progress,
} from "../lib/trip";
import { boardedTrain, mergeTrains, ourTrainGone, rolledOnTrain, trainsAskDue, trainsToCome, type TrainsAsked } from "../lib/trip-trains";

const recorded = JSON.parse(readFileSync(new URL("./data/journeys-hackescher-markt-ostkreuz.json", import.meta.url), "utf8")) as {
  journeys: BvgJourney[];
};
const trains = otherTrainsOf(recorded.journeys);
const clock = (hhmmss: string) => Date.parse(`2026-12-04T${hhmmss}+01:00`);
const iso = (hhmmss: string) => new Date(clock(hhmmss)).toISOString();
const train = (line: string, leaves: string) => trains.find((t) => t.line === line && Date.parse(t.time) === clock(leaves))!;

const HACKESCHER: LonLat = [13.402359, 52.522605];
const ALEXANDERPLATZ: LonLat = [13.411267, 52.521508];
const JANNOWITZ: LonLat = [13.418027, 52.515503];
const OSTBAHNHOF: LonLat = [13.435089, 52.510335];
const WARSCHAUER: LonLat = [13.449157, 52.505768];
const OSTKREUZ: LonLat = [13.469221, 52.503116];
const KARLSHORST: LonLat = [13.525853, 52.481111];
const line = [HACKESCHER, ALEXANDERPLATZ, JANNOWITZ, OSTBAHNHOF, WARSCHAUER, OSTKREUZ];
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });

const s7: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S7",
  headsign: "Ahrensfelde",
  from: station("S Hackescher Markt", HACKESCHER),
  to: station("S Ostkreuz", OSTKREUZ),
  startTime: iso("16:13:00"),
  endTime: iso("16:23:00"),
  durationSec: 600,
  geometry: line,
  stops: [
    { ...station("S+U Alexanderplatz", ALEXANDERPLATZ), departure: iso("16:15:00") },
    { ...station("S+U Jannowitzbrücke", JANNOWITZ), departure: iso("16:17:00") },
    { ...station("S Ostbahnhof", OSTBAHNHOF), departure: iso("16:19:00") },
    { ...station("S+U Warschauer Str.", WARSCHAUER), departure: iso("16:21:00") },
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
const WEST: LonLat = [13.38, 52.5226];
// Made up: 10 min by bike east of S Ostkreuz, more than 1 km from S Karlshorst.
const AFTER: LonLat = [13.505, 52.49];
const itinerary: Itinerary = {
  startTime: iso("16:03:00"),
  endTime: iso("16:35:00"),
  durationSec: 32 * 60,
  transfers: 0,
  legs: [bike(WEST, HACKESCHER, "16:03:00", "16:11:00"), s7, bike(OSTKREUZ, AFTER, "16:25:00", "16:35:00")],
};
const track = buildTrack(itinerary);
const cumulative = cumulativeDistances(line);
const lengthM = cumulative.at(-1)!;
function onLine(m: number): LonLat {
  const i = Math.max(1, cumulative.findIndex((c) => c >= m));
  const f = (m - cumulative[i - 1]) / (cumulative[i] - cumulative[i - 1]);
  return [line[i - 1][0] + f * (line[i][0] - line[i - 1][0]), line[i - 1][1] + f * (line[i][1] - line[i - 1][1])];
}
const PLATFORM = onLine(60);
const STILL = { fresh: true, speedMps: 0 };

test("the real answer: the S3, the planned S7 and the S5 leave first, the S3 of 16:18 is the fourth", () => {
  assert.deepEqual(
    trains.map((t) => `${t.line} ${new Date(t.time).toISOString().slice(11, 16)}`),
    ["S3 15:10", "S7 15:13", "S5 15:15", "S3 15:18", "S7 15:23", "S5 15:25"],
  );
});

test("letting three trains go: the banner rolls on to the next one each time, never 'you missed'", () => {
  const p = locate(track, PLATFORM, 0, 0, 10);
  assert.equal(p.legIndex, 1);
  // Before ours leaves, ours: the S3 at 16:10 is the "or" hint (lib/trip-trains.ts earlierTrain), not the train to take.
  assert.equal(rolledOnTrain(s7, trains, clock("16:09:00")), null);
  assert.equal(ourTrainGone(s7, trains, clock("16:13:20")), false);
  // Each train gone without the rider: the next to leave for S Ostkreuz.
  for (const [now, expected] of [
    ["16:13:31", "S5 16:15"],
    ["16:15:31", "S3 16:18"],
  ] as const) {
    assert.equal(tripMoment(track, p, clock(now), STILL).kind, "waiting", now);
    const next = rolledOnTrain(s7, trains, clock(now))!;
    assert.equal(`${next.line} ${formatBerlin(next.time)}`, expected, now);
  }
  // Waiting for the S3: the trip arrives with it, then rides on.
  const s3 = train("S3", "16:18:00");
  const arrival = estimateArrival(track, p, clock("16:16:00"), STILL, Date.parse(s3.arrival!));
  assert.equal(arrival.atMs, clock("16:31:00") + 10 * 60_000);
  assert.equal(arrival.missed, undefined);
});

test("boarding the fourth, an S3 of another line than planned: it is the one, and the trip follows its arrival", () => {
  let before: Progress | null = locate(track, PLATFORM, 0, 0, 10);
  let legIndex = before.legIndex;
  let movedAt: number | undefined;
  let last = before;
  // Standing until the S3 leaves at 16:18, then 15 m/s along the line.
  for (let ms = clock("16:17:00"); ms <= clock("16:20:00"); ms += 5000) {
    const t = (ms - clock("16:18:00")) / 1000;
    const m = t <= 0 ? 60 : 60 + 15 * t;
    const speed = t <= 0 ? 0 : 15;
    const p = locate(track, onLine(m), legIndex, speed, 10);
    legIndex = p.legIndex;
    if (movedAt === undefined && movedOffOnTrain(track, before, p, speed)) movedAt = ms;
    before = p;
    last = p;
  }
  assert.ok(movedAt !== undefined);
  const boarded = boardedTrain(s7, trains, movedAt);
  assert.equal(boarded?.line, "S3");
  assert.equal(boarded?.time, train("S3", "16:18:00").time);
  const now = clock("16:20:00");
  assert.equal(tripMoment(track, last, now, { fresh: true, speedMps: 15 }).kind, "on-train");
  const arrival = estimateArrival(track, last, now, { fresh: true, speedMps: 15 }, Date.parse(boarded!.arrival!));
  // At S Ostkreuz at 16:31, then the 10-minute ride: 16:41, not the plan's 16:35.
  assert.equal(arrival.atMs, clock("16:41:00"));
});

test("the planned S7 boarded on time: nothing rolls on, nothing changes", () => {
  assert.equal(rolledOnTrain(s7, trains, clock("16:12:30")), null);
  assert.equal(boardedTrain(s7, trains, clock("16:13:30")), null);
  const p = locate(track, onLine(1500), 1, 15, 10);
  const arrival = estimateArrival(track, p, clock("16:16:00"), { fresh: true, speedMps: 15 });
  assert.equal(arrival.delayMin, 0);
});

test("standing 20 minutes with an empty list, then an answer: asked again, spaced, six times at most", () => {
  let asked: TrainsAsked | undefined;
  const asks: number[] = [];
  let list: OtherTrain[] | null = null;
  for (let s = 0; s <= 20 * 60; s += 5) {
    const now = clock("16:11:00") + s * 1000;
    if (trainsAskDue(asked, list ? trainsToCome(list, now) : null, now)) {
      asked = { asks: (asked?.asks ?? 0) + 1, lastMs: now };
      asks.push(s);
      // The BVG answers only the fifth time.
      if (asks.length === 5) list = mergeTrains(list ?? [], trains);
    }
  }
  // 30 s apart after an empty answer three times, then every 2 min; the list answered at 5:00 and
  // ran short (fewer than 2 to come) once the S7 of 16:23 had gone, so the last ask was at 16:23:35.
  assert.deepEqual(asks, [0, 30, 60, 180, 300, 755]);
  // Even standing still in the station for 20 min, the banner waits, for the next one.
  const p = locate(track, PLATFORM, 0, 0, 10);
  assert.equal(tripMoment(track, p, clock("16:31:00"), STILL).kind, "waiting");
});

test("asking again merges: a train in the old list but not the new one stays (it may be the one boarded)", () => {
  const early = trains.slice(0, 3);
  const later = trains.slice(2).map((t) => ({ ...t, track: "4" }));
  const merged = mergeTrains(early, later);
  assert.equal(merged.length, trains.length);
  assert.equal(merged.find((t) => t.line === "S5")?.track, "4");
  assert.equal(trainsToCome(merged, clock("16:24:00")), 1);
});

test("after the rolled-on S3, past S Ostkreuz to S Karlshorst, riding 1.1 km off the route: a new route within 5 s", () => {
  // Along the S3 beyond S Ostkreuz: at train speed the rider stays on the train leg.
  let legIndex = 1;
  for (const f of [0.2, 0.5, 0.8]) {
    const at: LonLat = [OSTKREUZ[0] + f * (KARLSHORST[0] - OSTKREUZ[0]), OSTKREUZ[1] + f * (KARLSHORST[1] - OSTKREUZ[1])];
    legIndex = locate(track, at, legIndex, 15, 10).legIndex;
    assert.equal(legIndex, 1);
  }
  // Off at S Karlshorst, riding away at 4 m/s with good fixes: the bike leg, far off it.
  let off: OffRoute = ON_ROUTE;
  const start = clock("16:39:00");
  for (let s = 0; s <= 10; s += 1) {
    const at: LonLat = [KARLSHORST[0] - s * 0.00003, KARLSHORST[1] - s * 0.00002];
    const p = locate(track, at, legIndex, 4, 10);
    legIndex = p.legIndex;
    assert.equal(track.legs[legIndex].leg.mode, "BIKE");
    assert.ok(p.offRouteM > 900, `${p.offRouteM} m off`);
    off = offRouteAfter(off, track, p, start + s * 1000, { accuracyM: 10, speedMps: 4 });
  }
  assert.equal(rerouteDue(off, { lastAt: 0, inFlight: false, noneLeft: false }, start + 4999), false);
  assert.equal(rerouteDue(off, { lastAt: 0, inFlight: false, noneLeft: false }, start + 5000), true);
});

function formatBerlin(time: string): string {
  return new Date(time).toLocaleTimeString("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
}
