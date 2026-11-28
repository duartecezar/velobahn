// Other trains to the same get-off station, in an opened train leg: which legs ask, reading the
// BVG's journeys (a recorded answer from S+U Berlin Hauptbahnhof to S+U Alexanderplatz on
// 2026-11-20, and made-up ones), the two-minute cache, and an empty list on any trouble.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { otherTrains } from "../lib/api-client";
import type { Leg, OtherTrain } from "../lib/contract";
import {
  OTHER_TRAINS_SHOWN,
  OTHER_TRAINS_TTL_MS,
  otherTrainsAsker,
  otherTrainsKey,
  otherTrainsOf,
  otherTrainsShown,
  wantsOtherTrains,
  type BvgJourney,
} from "../lib/other-trains";

const recorded = JSON.parse(readFileSync(new URL("./data/journeys-hauptbahnhof-alexanderplatz.json", import.meta.url), "utf8")) as {
  journeys: BvgJourney[];
};

const leg = (transitMode?: string, extra: Partial<Leg> = {}): Leg => ({
  mode: "TRANSIT",
  ...(transitMode ? { transitMode, lineName: transitMode === "SUBWAY" ? "U5" : transitMode === "TRAM" ? "M4" : "S7" } : {}),
  headsign: "Ahrensfelde",
  from: { name: "S+U Berlin Hauptbahnhof", lat: 52.53, lon: 13.37, stopId: "stop-1" },
  to: { name: "S+U Alexanderplatz", lat: 52.52, lon: 13.41, stopId: "stop-2" },
  startTime: "2026-11-20T08:48:00Z",
  endTime: "2026-11-20T08:54:00Z",
  durationSec: 360,
  geometry: [],
  realTime: true,
  ...extra,
});

const ride = (line: string, product: string, departure: string, extra: Record<string, unknown> = {}) => ({
  line: { name: line, product },
  plannedDeparture: departure,
  departure,
  arrival: new Date(Date.parse(departure) + 6 * 60_000).toISOString(),
  ...extra,
});

test("which legs ask: S-Bahn, U-Bahn and regional trains, never a tram, a bus, a bike or a cancelled train", () => {
  assert.equal(wantsOtherTrains(leg("SUBURBAN")), true);
  assert.equal(wantsOtherTrains(leg("SUBWAY")), true);
  assert.equal(wantsOtherTrains(leg("REGIONAL_RAIL")), true);
  assert.equal(wantsOtherTrains(leg("TRAM")), false);
  assert.equal(wantsOtherTrains(leg("BUS")), false);
  assert.equal(wantsOtherTrains({ ...leg("SUBURBAN"), mode: "BIKE" }), false);
  assert.equal(wantsOtherTrains(leg("SUBURBAN", { cancelled: true })), false);
});

test("the recorded answer: every train to Alexanderplatz by arrival; an opened S7 leg shows the other lines", () => {
  const trains = otherTrainsOf(recorded.journeys);
  assert.deepEqual(
    trains.map((t) => `${t.line} ${t.scheduledTime.slice(11, 16)}`),
    ["S3 09:46", "S7 09:48", "S5 09:51", "S3 09:53", "S9 09:56", "S7 09:58"],
  );
  // The S7's own next trains are in the "Next" list just above.
  assert.deepEqual(
    otherTrainsShown(trains, Date.parse("2026-11-20T09:40:00+01:00"), "S7").map((t) => t.line),
    ["S3", "S5", "S3", "S9"],
  );
  assert.deepEqual(trains[0], {
    line: "S3",
    mode: "SUBURBAN",
    headsign: "S Erkner Bhf",
    time: "2026-11-20T09:46:00+01:00",
    scheduledTime: "2026-11-20T09:46:00+01:00",
    arrival: "2026-11-20T09:52:00+01:00",
    track: "15",
    cancelled: false,
  });
});

test("only one train the whole way: no walk, no change, no tram; a cancelled one last; a moved platform", () => {
  const trains = otherTrainsOf([
    { legs: [ride("U5", "subway", "2026-11-20T08:50:00Z", { departurePlatform: "2", plannedDeparturePlatform: "1" })] },
    { legs: [ride("RE1", "regional", "2026-11-20T08:55:00Z", { arrival: "2026-11-20T08:59:00Z" })] },
    { legs: [ride("S5", "suburban", "2026-11-20T08:49:00Z", { cancelled: true })] },
    { legs: [ride("S3", "suburban", "2026-11-20T08:52:00Z", { departure: "2026-11-20T08:54:00Z", arrival: "2026-11-20T09:00:00Z" })] },
    // The same S3 again (HAFAS can list a train twice): once.
    { legs: [ride("S3", "suburban", "2026-11-20T08:52:00Z", { departure: "2026-11-20T08:54:00Z", arrival: "2026-11-20T09:00:00Z" })] },
    { legs: [{ walking: true }, ride("S9", "suburban", "2026-11-20T08:51:00Z")] },
    { legs: [ride("S9", "suburban", "2026-11-20T08:51:00Z"), ride("U8", "subway", "2026-11-20T09:00:00Z")] },
    { legs: [ride("M4", "tram", "2026-11-20T08:50:00Z")] },
    { legs: [{ walking: true }] },
    {},
  ]);
  assert.deepEqual(
    trains.map((t) => t.line),
    ["U5", "RE1", "S3", "S5"],
  );
  const [u5, re1, s3, s5] = trains;
  assert.equal(u5.track, "2");
  assert.equal(u5.scheduledTrack, "1");
  assert.equal(re1.mode, "REGIONAL_RAIL");
  // Late: the live departure, the planned one kept beside it, and the arrival.
  assert.equal(s3.time, "2026-11-20T08:54:00Z");
  assert.equal(s3.scheduledTime, "2026-11-20T08:52:00Z");
  assert.equal(s5.cancelled, true);
  assert.equal(s5.arrival, undefined);
});

test("shown: the trains still to come, four at most", () => {
  const trains = otherTrainsOf(
    ["08:40", "08:50", "08:51", "08:52", "08:53", "08:54"].map((hm, i) => ({
      legs: [ride(`S${i + 1}`, "suburban", `2026-11-20T${hm}:00Z`)],
    })),
  );
  const shown = otherTrainsShown(trains, Date.parse("2026-11-20T08:45:00Z"));
  assert.equal(shown.length, OTHER_TRAINS_SHOWN);
  assert.deepEqual(
    shown.map((t) => t.line),
    ["S2", "S3", "S4", "S5"],
  );
});

test("the cache: one call per leg in two minutes, and an empty list when the call fails", async () => {
  let clock = 0;
  let asked = 0;
  const ask = otherTrainsAsker(
    async () => {
      asked++;
      return otherTrainsOf(recorded.journeys);
    },
    () => clock,
  );
  const s7 = leg("SUBURBAN");
  const [a, b] = await Promise.all([ask(s7), ask(structuredClone(s7))]);
  assert.equal(b, a);
  clock = OTHER_TRAINS_TTL_MS - 1;
  await ask(s7);
  assert.equal(asked, 1);
  // Another leg: another get-off station, or a later train.
  await ask({ ...s7, to: { ...s7.to, stopId: "stop-3" } });
  await ask({ ...s7, startTime: "2026-11-20T08:58:00Z" });
  assert.equal(asked, 3);
  clock = OTHER_TRAINS_TTL_MS;
  await ask(s7);
  assert.equal(asked, 4);
  assert.notEqual(otherTrainsKey(s7), otherTrainsKey({ ...s7, lineName: "S5" }));

  const failing = otherTrainsAsker(async () => {
    throw new Error("offline");
  });
  assert.deepEqual(await failing(s7), []);
});

test("the cache keeps no empty answer, and keeps the trip's question apart", async () => {
  let asked = 0;
  const fromNow: boolean[] = [];
  let answer: OtherTrain[] = [];
  const ask = otherTrainsAsker(
    async (_leg, now) => {
      asked++;
      fromNow.push(now);
      return answer;
    },
    () => 0,
  );
  const s7 = leg("SUBURBAN");
  // The BVG answered nothing (slow, or down): the next call asks again, and is kept once it answers.
  assert.deepEqual(await ask(s7, true), []);
  await Promise.resolve();
  answer = otherTrainsOf(recorded.journeys);
  assert.equal((await ask(s7, true)).length, answer.length);
  await ask(s7, true);
  assert.equal(asked, 2);
  // The planner's question for the same leg is another one.
  await ask(s7);
  assert.equal(asked, 3);
  assert.deepEqual(fromNow, [true, true, false]);
});

test("through our server: the leg's stations, and nothing on any trouble", async (t) => {
  const urls: string[] = [];
  const good = otherTrainsOf(recorded.journeys);
  t.mock.method(globalThis, "fetch", async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify({ trains: [...good, { line: "", mode: "SUBURBAN" }, null] }), { status: 200 });
  });
  const s7 = leg("SUBURBAN", { startTime: new Date(Date.now() + 30 * 60_000).toISOString() });
  assert.deepEqual(await otherTrains(s7), good);
  const params = new URL(urls[0], "http://localhost").searchParams;
  assert.equal(params.get("line"), null);
  assert.equal(params.get("product"), "suburban");
  assert.equal(params.get("toName"), "S+U Alexanderplatz");
  // Five minutes before the planned train, as for the "Next" list.
  assert.equal(Date.parse(params.get("time")!), Date.parse(s7.startTime) - 5 * 60_000);
  // During a trip, from 5 min before now when that is earlier: an earlier train is in the list.
  const before = Date.now();
  await otherTrains(s7, true);
  const tripTime = Date.parse(new URL(urls[1], "http://localhost").searchParams.get("time")!);
  assert.ok(tripTime >= before - 5 * 60_000 && tripTime <= Date.now() - 5 * 60_000);
  urls.pop();
  // A tram is never asked about.
  assert.deepEqual(await otherTrains(leg("TRAM")), []);
  assert.equal(urls.length, 1);
  t.mock.method(globalThis, "fetch", async () => new Response("down", { status: 503 }));
  assert.deepEqual(await otherTrains(s7), []);
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("offline");
  });
  assert.deepEqual(await otherTrains(s7), []);
});
