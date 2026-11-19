// Filling the platforms Transitous lacks from the BVG, when a route card is opened: which legs
// are asked about, the two-minute cache, the daily limit, and what shows when the BVG fails.
// Made-up legs and answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { trainStatus } from "../lib/api-client";
import type { Leg } from "../lib/contract";
import { dailyLimit } from "../lib/daily-limit";
import { boardingPlatform, platformText } from "../lib/platform";
import { FILL_TTL_MS, fillKey, legsToFill, needsPlatform, platformFiller } from "../lib/platform-fill";
import type { TrainCheck } from "../lib/train-status";

const leg = (mode: Leg["mode"], transitMode?: string, extra: Partial<Leg> = {}, track?: string): Leg => ({
  mode,
  ...(transitMode ? { transitMode, lineName: transitMode === "SUBWAY" ? "U6" : transitMode === "TRAM" ? "M4" : "S46" } : {}),
  headsign: "Westend",
  from: { name: "S Somewhere", lat: 52.5, lon: 13, stopId: "stop-1", ...(track ? { track } : {}) },
  to: { name: "S Elsewhere", lat: 52.5, lon: 13.1 },
  startTime: "2026-11-20T08:00:00Z",
  endTime: "2026-11-20T08:08:00Z",
  durationSec: 480,
  geometry: [],
  realTime: true,
  ...extra,
});

test("the trigger: only an opened card's trains without a platform from Transitous", () => {
  const s46 = leg("TRANSIT", "SUBURBAN");
  assert.equal(needsPlatform(s46), true);
  assert.equal(needsPlatform(leg("TRANSIT", "SUBWAY", {}, "2")), false);
  assert.equal(needsPlatform(leg("TRANSIT", "REGIONAL_RAIL")), true);
  // Trams, buses, bikes, a train with no line name, and a cancelled one: never asked about.
  assert.equal(needsPlatform(leg("TRANSIT", "TRAM")), false);
  assert.equal(needsPlatform(leg("TRANSIT", "BUS")), false);
  assert.equal(needsPlatform(leg("BIKE")), false);
  assert.equal(needsPlatform({ ...s46, lineName: undefined }), false);
  assert.equal(needsPlatform({ ...s46, cancelled: true }), false);
  const card = [
    leg("BIKE"),
    s46,
    leg("WALK"),
    leg("TRANSIT", "SUBWAY", {}, "2"),
    leg("TRANSIT", "SUBURBAN", { lineName: "S41" }),
    leg("BIKE"),
  ];
  assert.deepEqual(
    legsToFill(card).map((l) => l.lineName),
    ["S46", "S41"],
  );
});

test("the cache: one call per train in two minutes, even while the first is on its way", async () => {
  let clock = 0;
  const asked: string[] = [];
  const fill = platformFiller(
    async (l) => {
      asked.push(l.lineName!);
      return { status: "running", platform: "2" };
    },
    () => clock,
  );
  const s46 = leg("TRANSIT", "SUBURBAN");
  const [a, b] = await Promise.all([fill(s46), fill(structuredClone(s46))]);
  assert.deepEqual(a, { status: "running", platform: "2" });
  assert.equal(b, a);
  clock = FILL_TTL_MS - 1;
  await fill(s46);
  assert.equal(asked.length, 1);
  // Another train (a later S46, or the other direction): its own call.
  await fill({ ...s46, startTime: "2026-11-20T08:20:00Z" });
  await fill({ ...s46, headsign: "Königs Wusterhausen" });
  assert.equal(asked.length, 3);
  // After two minutes, asked again.
  clock = FILL_TTL_MS;
  await fill(s46);
  assert.equal(asked.length, 4);
  assert.notEqual(fillKey(s46), fillKey({ ...s46, from: { ...s46.from, stopId: "stop-2" } }));
});

test("the daily limit: counted per purpose, so platforms never use up the cancellation checks", () => {
  let day = "2026-11-20";
  const limit = dailyLimit({ check: 3, platform: 2 }, () => day);
  assert.equal(limit.take("platform"), 1);
  assert.equal(limit.take("platform"), 2);
  assert.equal(limit.take("platform"), null);
  assert.equal(limit.take("check"), 1);
  assert.equal(limit.take("check"), 2);
  assert.equal(limit.take("check"), 3);
  assert.equal(limit.take("check"), null);
  day = "2026-11-21";
  assert.equal(limit.take("platform"), 1);
  assert.equal(limit.take("check"), 1);
});

test("a failure, the limit or no match: Transitous' platform, or nothing, and no error", async (t) => {
  const failing = platformFiller(async () => {
    throw new Error("offline");
  });
  const s46 = leg("TRANSIT", "SUBURBAN");
  const answer = await failing(s46);
  assert.deepEqual(answer, { status: "unknown" });
  assert.equal(boardingPlatform(s46, answer), null);
  // Transitous had one: that stays.
  const u6 = leg("TRANSIT", "SUBWAY", {}, "2");
  const unknown: TrainCheck = { status: "unknown" };
  assert.equal(platformText(boardingPlatform(u6, unknown)!), "Platform 2");
  // The BVG's answer, moved, shows as in v0.3.3.
  const moved: TrainCheck = { status: "running", platform: "3", plannedPlatform: "1" };
  assert.equal(platformText(boardingPlatform(s46, moved)!), "Platform 3 (was 1)");
  // Through our server: asked "for platform", and unknown when the server is over its limit or down.
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    urls.push(url);
    return new Response(JSON.stringify({ status: "unknown" }), { status: 200 });
  });
  assert.deepEqual(await trainStatus(s46, "platform"), { status: "unknown" });
  assert.match(urls[0], /[?&]for=platform(&|$)/);
  await trainStatus(s46);
  assert.doesNotMatch(urls[1], /for=/);
  t.mock.method(globalThis, "fetch", async () => new Response("down", { status: 503 }));
  assert.deepEqual(await trainStatus(s46, "platform"), { status: "unknown" });
});
