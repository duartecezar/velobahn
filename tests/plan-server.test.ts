import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlanRequest } from "../lib/contract";

const { GET } = await import("../app/api/plan/route");
const { plan } = await import("../lib/server/transitous");
const startTime = "2026-11-23T10:00:00Z";
const endTime = "2026-11-23T10:10:00Z";
const itinerary = (mode: string) => ({
  startTime, endTime, duration: 600, transfers: 0,
  legs: [{
    mode, startTime, endTime, duration: 600, realTime: false,
    from: { name: "Start", lat: 52.5, lon: 13 },
    to: { name: "End", lat: 52.51, lon: 13.01 },
    legGeometry: { points: "", precision: 5 },
  }],
});
const request: PlanRequest = { from: { lat: 52.5, lon: 13 }, to: { lat: 52.51, lon: 13.01 }, time: startTime, profiles: true };

test("plan fallback uses the right modes, cache and quota, and respects both allowed searches", async (t) => {
  let scenario = "empty";
  const calls: URLSearchParams[] = [];
  t.mock.method(console, "info", () => {});
  t.mock.method(Date, "now", () => Date.parse(startTime));
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const params = new URL(String(input)).searchParams;
    calls.push(params);
    const unflagged = params.get("requireBikeTransport") === "false";
    const least = params.get("maxPreTransitTime") === "300";
    // The S-Bahn-only search (v0.6.2) finds nothing here: the fallback is what this test is about.
    if (params.get("transitModes") === "SUBURBAN,REGIONAL_RAIL,REGIONAL_FAST_RAIL") return Response.json({ itineraries: [] });
    if ((scenario === "least-fails" && least) || (scenario === "fallback-fails" && unflagged)) return new Response("failed", { status: 503 });
    const transit = unflagged || (scenario === "main-train" && !least) || (scenario === "least-train" && least);
    return Response.json(transit ? { itineraries: [itinerary("TRAM")] } : { direct: least ? [] : [itinerary("BIKE")] });
  });
  const unknownCalls = () => calls.filter((p) => p.get("requireBikeTransport") === "false");
  const first = await plan(request);
  assert.equal(first.bikesUnknown?.length, 1);
  // Main, Least cycling, S-Bahn only, then without the bike condition.
  assert.equal(calls.length, 4);
  const params = unknownCalls()[0];
  assert.equal(params.get("transitModes"), "SUBURBAN,SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,TRAM,FERRY");
  assert.equal(params.get("maxDirectTime"), "0");
  assert.deepEqual(await plan(request), first);
  assert.equal(calls.length, 4, "all four cache hits are free");

  let minute = 1;
  const next = () => ({ ...request, time: new Date(Date.parse(startTime) + minute++ * 60_000).toISOString() });
  for (scenario of ["main-train", "least-train"]) {
    const before: number = calls.length;
    assert.equal((await plan(next())).bikesUnknown, undefined);
    assert.equal(calls.length - before, 3);
  }
  scenario = "least-fails";
  assert.equal((await plan(next())).bikesUnknown?.length, 1);
  scenario = "fallback-fails";
  assert.equal((await plan(next())).bikesUnknown, undefined);
  scenario = "empty";
  const beforeBikeOnly = calls.length;
  assert.equal((await plan({ ...next(), bikeOnly: true })).bikesUnknown, undefined);
  assert.equal(calls.length - beforeBikeOnly, 1);
  assert.equal(calls.at(-1)?.get("transitModes"), "");

  const beforePlain: number = calls.length;
  assert.equal((await plan({ ...next(), profiles: false })).bikesUnknown, undefined);
  assert.equal(calls.length - beforePlain, 1);
  const validResponse = await GET(new Request(`http://localhost/api/plan?${new URLSearchParams({
    from: "52.5,13", to: "52.51,13.01", time: startTime, profiles: "true",
  })}`));
  assert.equal(validResponse.status, 200);
  assert.deepEqual(await validResponse.json(), first);

  // Failed network requests count too; cached answers don't consume the forty-call allowance.
  while (unknownCalls().length < 40) assert.equal((await plan(next())).bikesUnknown?.length, 1);
  assert.equal((await plan(next())).bikesUnknown, undefined);
  assert.equal(unknownCalls().length, 40);
  assert.deepEqual(await plan(request), first, "cached fallback remains available after quota exhaustion");
  assert.equal(unknownCalls().length, 40);
});

test("invalid plan inputs are rejected before any upstream call", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected upstream call"); });
  const valid = { from: "52.5,13", to: "52.51,13.01" };
  const invalidInputs: Record<string, string>[] = [
    { from: "91,13" }, { to: "52,181" }, { from: ",13" }, { to: "52," }, { from: "52,13,14" },
    { time: "tomorrow" }, { arriveBy: "yes" }, { bikeOnly: "1" }, { profiles: "yes" },
  ];
  for (const invalid of invalidInputs) {
    const response = await GET(new Request(`http://localhost/api/plan?${new URLSearchParams({ ...valid, ...invalid })}`));
    assert.equal(response.status, 400, JSON.stringify(invalid));
  }
  assert.equal(fetch.mock.callCount(), 0);
});
