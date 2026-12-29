// BRouter failing (roadmap, 2026-12-17): after a timeout, a network error or a 5xx, from the route
// or the profile upload, no way round is asked for 2 min, so an outage costs at most one call per
// 2 min. An answer without a route is not a failure. Made-up points and answers.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { bikeRoute, elevatorRoute, BROUTER_RETRY_AFTER_MS, BUSY_RETRY_MS } = await import("../lib/server/brouter");

const T = Date.parse("2026-12-17T08:00:00Z");
const route = {
  features: [{ geometry: { coordinates: [[13.4, 52.5], [13.41, 52.51]] }, properties: { "track-length": "1500", messages: [], voicehints: [] } }],
};
type Reply = "ok" | "timeout" | "network" | 503 | 400 | "empty" | "busy";
/** brouter.de overloaded, as it answered on 2026-12-29 (BUG-075). */
const BUSY_TEXT = "operation killed by thread-priority-watchdog after 0 seconds";

/** Each test at its own hour, 7 h apart: the module's back-off and 6 h profile are shared by the file. */
let hour = 0;
function brouterMock(t: import("node:test").TestContext) {
  const base = T + hour++ * 7 * 3600_000;
  let now = base;
  let next: Reply = "ok";
  let upload: Reply = "ok";
  /** Replies for the next route calls, one each, before `next`. */
  const queue: Reply[] = [];
  const calls: string[] = [];
  t.mock.method(Date, "now", () => now);
  t.mock.method(console, "info", () => {});
  t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const kind = url.pathname.endsWith("/profile") ? "profile" : "route";
    calls.push(kind);
    const reply = kind === "profile" ? upload : queue.shift() ?? next;
    if (reply === "timeout") throw new DOMException("The operation timed out.", "TimeoutError");
    if (reply === "network") throw new TypeError("fetch failed");
    if (typeof reply === "number") return new Response("error", { status: reply });
    if (reply === "busy") return new Response(BUSY_TEXT, { status: 400 });
    if (kind === "profile") return Response.json({ profileid: "custom_1" });
    return Response.json(reply === "empty" ? { features: [] } : route);
  });
  let leg = 0;
  // A new leg each time, so the 1 h cache of answers never hides a call.
  const ask = () => {
    leg++;
    return bikeRoute({ lat: 52.5 + leg * 0.001, lon: 13.4 }, { lat: 52.51, lon: 13.41 });
  };
  return {
    calls,
    ask,
    at: (ms: number) => (now = base + ms),
    route: (r: Reply) => (next = r),
    then: (...r: Reply[]) => queue.push(...r),
    elevator: () => elevatorRoute({ lat: 52.5 + ++leg * 0.001, lon: 13.4 }, { lat: 52.501, lon: 13.401 }),
    upload: (r: Reply) => (upload = r),
  };
}

test("a timeout starts the back-off: no call 30 s later, a call again after 2 min", async (t) => {
  const b = brouterMock(t);
  assert.equal(BROUTER_RETRY_AFTER_MS, 2 * 60_000);
  assert.ok(await b.ask());
  assert.deepEqual(b.calls, ["profile", "route"]);
  b.route("timeout");
  b.at(10_000);
  assert.equal(await b.ask(), null);
  // The failed route with a profile uploaded earlier: no re-upload, the outage costs one call.
  assert.deepEqual(b.calls, ["profile", "route", "route"]);
  b.route("ok");
  b.at(40_000);
  assert.equal(await b.ask(), null);
  b.at(10_000 + 2 * 60_000 - 1);
  assert.equal(await b.ask(), null);
  assert.equal(b.calls.length, 3);
  b.at(10_000 + 2 * 60_000 + 1000);
  assert.ok(await b.ask());
  assert.deepEqual(b.calls, ["profile", "route", "route", "route"]);
});

test("a 5xx or a network error starts it too; an answer without a route doesn't", async (t) => {
  const b = brouterMock(t);
  assert.ok(await b.ask());
  for (const [i, failure] of ([503, "network"] as const).entries()) {
    const start = (i + 1) * 10 * 60_000;
    b.at(start);
    b.route(failure);
    assert.equal(await b.ask(), null);
    const before = b.calls.length;
    b.route("ok");
    b.at(start + 30_000);
    assert.equal(await b.ask(), null);
    assert.equal(b.calls.length, before, `no call during the back-off after ${failure}`);
  }
  // BRouter answers, without a route: no back-off, the next leg is asked at once.
  b.at(60 * 60_000);
  b.route("empty");
  assert.equal(await b.ask(), null);
  b.route("ok");
  b.at(60 * 60_000 + 1000);
  const before = b.calls.length;
  assert.ok(await b.ask());
  assert.equal(b.calls.length, before + 1);
});

test("a 4xx is BRouter's answer, not an outage: no back-off", async (t) => {
  const b = brouterMock(t);
  b.route(400);
  assert.equal(await b.ask(), null);
  b.route("ok");
  b.at(1000);
  assert.ok(await b.ask());
});

test("a failed profile upload is the same failure: one call, then 2 min without", async (t) => {
  const b = brouterMock(t);
  b.upload("timeout");
  assert.equal(await b.ask(), null);
  assert.deepEqual(b.calls, ["profile"]);
  b.upload("ok");
  b.at(30_000);
  assert.equal(await b.ask(), null);
  assert.deepEqual(b.calls, ["profile"]);
  b.at(2 * 60_000 + 1000);
  assert.ok(await b.ask());
  assert.deepEqual(b.calls, ["profile", "profile", "route"]);
});

test("BUG-075: brouter.de overloaded once: asked again after a moment, and the way round comes", async (t) => {
  const b = brouterMock(t);
  b.then("busy");
  const started = performance.now();
  assert.ok(await b.ask());
  assert.ok(performance.now() - started >= BUSY_RETRY_MS - 50);
  assert.deepEqual(b.calls, ["profile", "route", "route"]);
});

test("BUG-075: brouter.de overloaded twice: the back-off, not a 4xx answer", async (t) => {
  const b = brouterMock(t);
  b.then("busy", "busy");
  assert.equal(await b.ask(), null);
  assert.deepEqual(b.calls, ["profile", "route", "route"]);
  b.at(30_000);
  assert.equal(await b.ask(), null);
  assert.equal(b.calls.length, 3, "no call during the back-off");
});

test("BUG-075: an elevator piece refused by an overloaded brouter.de isn't kept a day as no piece", async (t) => {
  const b = brouterMock(t);
  b.then("busy", "busy");
  const first = b.elevator();
  assert.equal(await first, null);
  assert.deepEqual(b.calls, ["route", "route"]);
  // After the back-off the same pair is asked again, and answers.
  b.at(BROUTER_RETRY_AFTER_MS + 1000);
  const again = await elevatorRoute({ lat: 52.501, lon: 13.4 }, { lat: 52.501, lon: 13.401 });
  assert.equal(b.calls.length, 3);
  assert.ok(again);
});
