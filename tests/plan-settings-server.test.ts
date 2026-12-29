// Settings in every search (v0.4): the rider's speed and the train types left out reach the main
// search, Least cycling, the search without the bike condition and Bike only, and each is part of
// the cache key. Made-up points and answers.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlanRequest } from "../lib/contract";

const { GET } = await import("../app/api/plan/route");
const { plan } = await import("../lib/server/transitous");
const startTime = "2026-11-24T10:00:00Z";
const endTime = "2026-11-24T10:10:00Z";
const ride = {
  startTime, endTime, duration: 600, transfers: 0,
  legs: [{ mode: "BIKE", startTime, endTime, duration: 600, realTime: false, from: { name: "Start", lat: 52.5, lon: 13 }, to: { name: "End", lat: 52.51, lon: 13.01 }, legGeometry: { points: "", precision: 5 } }],
};

test("speed and train types reach every /plan call, and are part of its cache key", async (t) => {
  const calls: URLSearchParams[] = [];
  t.mock.method(console, "info", () => {});
  t.mock.method(Date, "now", () => Date.parse(startTime));
  // Only the ride all the way: the search without the bike condition follows too.
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    calls.push(new URL(String(input)).searchParams);
    return Response.json({ direct: [ride] });
  });
  const request: PlanRequest = { from: { lat: 52.5, lon: 13 }, to: { lat: 52.51, lon: 13.01 }, time: startTime, profiles: true };

  await plan(request);
  // Main, Least cycling, S-Bahn only (v0.6.2), then without the bike condition.
  assert.equal(calls.length, 4);
  assert.ok(calls.every((p) => p.get("cyclingSpeed") === "3.69"), "13.3 km/h when none is set, as before");
  assert.equal(calls[0].get("transitModes"), "SUBURBAN,SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,TRAM,BUS,FERRY");
  assert.equal(calls[2].get("transitModes"), "SUBURBAN,REGIONAL_RAIL,REGIONAL_FAST_RAIL");
  assert.equal(calls[2].get("maxDirectTime"), "0");

  await plan({ ...request, speedKmh: 17, avoid: ["sbahn", "tram"] });
  const set = calls.slice(4);
  assert.equal(set.length, 4, "another speed misses the cache");
  assert.ok(set.every((p) => p.get("cyclingSpeed") === "4.72"));
  // Main and Least cycling without S-Bahn and trams; the search without the bike condition too, trams included.
  assert.equal(set[0].get("transitModes"), "SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,BUS,FERRY");
  assert.equal(set[1].get("transitModes"), "SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,BUS,FERRY");
  assert.equal(set[1].get("maxDirectTime"), "0");
  // S-Bahn only, without the S-Bahn: the regional trains.
  assert.equal(set[2].get("transitModes"), "REGIONAL_RAIL,REGIONAL_FAST_RAIL");
  assert.equal(set[3].get("requireBikeTransport"), "false");
  assert.equal(set[3].get("transitModes"), "SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,FERRY");

  // The same settings again: from the cache. Only the types left out changed: asked again.
  await plan({ ...request, speedKmh: 17, avoid: ["sbahn", "tram"] });
  assert.equal(calls.length, 8);
  await plan({ ...request, speedKmh: 17, avoid: ["sbahn"] });
  // The S-Bahn-only search is the same as before (no S-Bahn, regional only): from the cache.
  assert.equal(calls.length, 11);
  assert.equal(calls[10].get("transitModes"), "SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,TRAM,FERRY");

  // Bike only: the speed, no trains.
  await plan({ from: request.from, to: request.to, time: startTime, bikeOnly: true, speedKmh: 20 });
  assert.equal(calls.at(-1)?.get("cyclingSpeed"), "5.56");
  assert.equal(calls.at(-1)?.get("transitModes"), "");
});

test("the plan route reads speed and types, and refuses what the app never sends", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("unexpected upstream call");
  });
  for (const bad of ["speed=7.5", "speed=26", "speed=fast", "avoid=bus", "avoid=sbahn,ubahn,regional,tram"]) {
    const res = await GET(new Request(`http://localhost/api/plan?from=52.5,13&to=52.51,13.01&${bad}`));
    assert.equal(res.status, 400, bad);
  }
  assert.equal(fetch.mock.callCount(), 0);
});
