import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
const { bikeRoute } = await import("../lib/server/brouter");
const { importGoogleList, ImportLimitError } = await import("../lib/server/google-list");
const { weatherAt, WeatherLimitError } = await import("../lib/server/weather");

const DAY = Date.UTC(2026, 10, 23, 12);
const NEXT_DAY = DAY + 24 * 3600_000;

test("weather keeps its 1000-call daily quota, free cache hits and UTC reset", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: DAY });
  t.mock.method(console, "info", () => {});
  let ok = true;
  const fetch = t.mock.method(globalThis, "fetch", async () => ok
    ? Response.json({ current: { temperature_2m: 8 } })
    : new Response("failed", { status: 503 }));
  const cached = await weatherAt(52.5, 13.4);
  assert.ok(cached);
  assert.deepEqual(await weatherAt(52.5, 13.4), cached);
  assert.equal(fetch.mock.callCount(), 1);
  ok = false;
  for (let i = 1; i < 1000; i++) assert.equal(await weatherAt(52.6, 13.4), null);
  await assert.rejects(() => weatherAt(52.6, 13.4), WeatherLimitError);
  assert.deepEqual(await weatherAt(52.5, 13.4), cached);
  assert.equal(fetch.mock.callCount(), 1000);
  t.mock.timers.setTime(NEXT_DAY);
  assert.equal(await weatherAt(52.6, 13.4), null);
  assert.equal(fetch.mock.callCount(), 1001);
});

test("Google counts 50 imports, including failures, rather than their individual requests", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: DAY });
  t.mock.method(console, "info", () => {});
  const fetch = t.mock.method(globalThis, "fetch", async (url: string) => url.includes("maps.app.goo.gl")
    ? new Response(null, { status: 302, headers: { location: "https://www.google.com/maps/placelists/list/example-list" } })
    : new Response("missing", { status: 404 }));
  for (let i = 0; i < 50; i++) await assert.rejects(() => importGoogleList({ short: "https://maps.app.goo.gl/example-list" }));
  assert.equal(fetch.mock.callCount(), 100);
  await assert.rejects(() => importGoogleList({ id: "example-list" }), ImportLimitError);
  assert.equal(fetch.mock.callCount(), 100);
  t.mock.timers.setTime(NEXT_DAY);
  await assert.rejects(() => importGoogleList({ id: "example-list" }));
  assert.equal(fetch.mock.callCount(), 101);
});

test("BRouter counts uploads within 150 requests and serves cached answers after the limit", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: DAY });
  t.mock.method(console, "info", () => {});
  t.mock.method(console, "warn", () => {});
  const fetch = t.mock.method(globalThis, "fetch", async (url: string) => Response.json(
    url.endsWith("/profile") ? { profileid: "custom_1" } : { features: [] },
  ));
  const from = { lat: 52.5, lon: 13.4 };
  const to = { lat: 52.51, lon: 13.41 };
  assert.equal(await bikeRoute(from, to), null);
  assert.equal(await bikeRoute(from, to), null);
  assert.equal(fetch.mock.callCount(), 2, "one profile upload and one cached empty route");
  for (let i = 1; i < 149; i++) await bikeRoute(from, { ...to, lon: to.lon + i / 10000 });
  assert.equal(fetch.mock.callCount(), 150);
  assert.equal(await bikeRoute(from, { ...to, lon: 13.5 }), null);
  assert.equal(await bikeRoute(from, to), null);
  assert.equal(fetch.mock.callCount(), 150);
  t.mock.timers.setTime(NEXT_DAY);
  assert.equal(await bikeRoute(from, to), null);
  assert.equal(fetch.mock.callCount(), 152, "the expired profile and route are both requested again");
});
