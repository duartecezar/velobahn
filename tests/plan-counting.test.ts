// The route search counted (v0.8.0, lib/usage-counts.ts): with counting on, /api/plan answers
// exactly as without it, and the count gets the outcome's names only, never the request.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

const { GET } = await import("../app/api/plan/route");
const { planGet } = await import("../lib/server/plan-route");

const startTime = "2027-01-12T10:00:00Z";
const itinerary = {
  startTime, endTime: "2027-01-12T10:10:00Z", duration: 600, transfers: 0,
  legs: [{ mode: "BIKE", startTime, endTime: "2027-01-12T10:10:00Z", duration: 600, realTime: false, from: { name: "Start", lat: 52.5, lon: 13 }, to: { name: "End", lat: 52.51, lon: 13.01 }, legGeometry: { points: "", precision: 5 } }],
};
let minute = 0;
/** A new minute each time: never the cache's answer. */
const url = (bikeOnly: boolean) =>
  `http://localhost/api/plan?${new URLSearchParams({ from: "52.5,13", to: "52.51,13.01", time: new Date(Date.parse(startTime) + minute++ * 60_000).toISOString(), ...(bikeOnly ? { bikeOnly: "true" } : {}) })}`;

function transitous(t: TestContext, answer: () => Response) {
  t.mock.method(console, "info", () => {});
  t.mock.method(console, "warn", () => {});
  t.mock.method(Date, "now", () => Date.parse(startTime));
  t.mock.method(globalThis, "fetch", async () => answer());
}

async function both(make: () => string) {
  const counted: string[][] = [];
  const plain = await GET(new Request(make()));
  minute--;
  const withCount = await planGet(new Request(make()), (names) => counted.push(names));
  return { plain, withCount, counted };
}

test("a route found: the same answer with counting on, and one 'search'", async (t) => {
  transitous(t, () => Response.json({ direct: [itinerary] }));
  const { plain, withCount, counted } = await both(() => url(true));
  assert.equal(withCount.status, plain.status);
  assert.equal(withCount.headers.get("content-type"), plain.headers.get("content-type"));
  assert.deepEqual(await withCount.json(), await plain.json());
  assert.deepEqual(counted, [["search"]]);
});

test("nothing found: the same answer, and 'search' with 'plan_no_result'", async (t) => {
  transitous(t, () => Response.json({ itineraries: [] }));
  const { plain, withCount, counted } = await both(() => url(true));
  assert.equal(withCount.status, 200);
  assert.deepEqual(await withCount.json(), await plain.json());
  assert.deepEqual(counted, [["search", "plan_no_result"]]);
});

test("Transitous fails: the same error, and 'search' with its code", async (t) => {
  transitous(t, () => new Response("busy", { status: 503 }));
  const { plain, withCount, counted } = await both(() => url(true));
  assert.equal(withCount.status, plain.status);
  assert.deepEqual(await withCount.json(), await plain.json());
  assert.equal(counted.length, 1);
  assert.equal(counted[0][0], "search");
  assert.match(counted[0][1], /^plan_error:[a-z_]+$/);
});

test("a bad request reaches no search and is not counted", async () => {
  const counted: string[][] = [];
  const res = await planGet(new Request("http://localhost/api/plan?from=x&to=y"), (names) => counted.push(names));
  assert.equal(res.status, 400);
  assert.deepEqual(counted, []);
});
