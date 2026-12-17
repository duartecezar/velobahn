// The piece to an elevator when brouter.de fails (roadmap, 2026-12-17): a timeout, a network error
// or a 5xx is not kept a day as "no route"; it starts the 2 min pause shared with the ways round,
// and the route comes back without the piece. BRouter's own "no route" is still kept a day.
// Made-up points and answers.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { GET } = await import("../app/api/elevator-route/route");
const { bikeRoute, elevatorRoute, BROUTER_RETRY_AFTER_MS } = await import("../lib/server/brouter");

const T = Date.parse("2026-12-17T08:00:00Z");
const piece = {
  features: [{ geometry: { coordinates: [[13.4, 52.5], [13.401, 52.501]] }, properties: { "track-length": "120", messages: [], voicehints: [] } }],
};
type Reply = "ok" | "timeout" | 503 | 400 | "empty";

/** Each test at its own hour, 7 h apart: the module's pause and profile are shared by the file. */
let hour = 0;
function brouterMock(t: import("node:test").TestContext) {
  const base = T + hour++ * 7 * 3600_000;
  let now = base;
  let reply: Reply = "ok";
  const calls: string[] = [];
  t.mock.method(Date, "now", () => now);
  t.mock.method(console, "info", () => {});
  t.mock.method(console, "warn", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const kind = url.pathname.endsWith("/profile") ? "profile" : url.searchParams.get("profile") === "trekking" ? "piece" : "round";
    calls.push(kind);
    if (kind === "profile") return Response.json({ profileid: "custom_1" });
    if (reply === "timeout") throw new DOMException("The operation timed out.", "TimeoutError");
    if (typeof reply === "number") return new Response("error", { status: reply });
    return Response.json(reply === "empty" ? { features: [] } : piece);
  });
  return { calls, at: (ms: number) => (now = base + ms), reply: (r: Reply) => (reply = r) };
}

const from = (i: number) => ({ lat: 52.5 + i * 0.0001, lon: 13.4 });
const to = { lat: 52.501, lon: 13.401 };

test("a 5xx on a piece isn't kept as no route: paused 2 min, then asked again", async (t) => {
  const b = brouterMock(t);
  b.reply(503);
  assert.equal(await elevatorRoute(from(1), to), null);
  assert.deepEqual(b.calls, ["piece"]);
  // Within the pause, the same piece and others: no call.
  b.reply("ok");
  b.at(30_000);
  assert.equal(await elevatorRoute(from(1), to), null);
  assert.equal(await elevatorRoute(from(2), to), null);
  assert.equal(b.calls.length, 1);
  // After it, the same piece is asked again, not answered "no route" from a day's cache.
  b.at(BROUTER_RETRY_AFTER_MS + 1000);
  assert.equal((await elevatorRoute(from(1), to))?.lengthM, 120);
  assert.deepEqual(b.calls, ["piece", "piece"]);
});

test("a timeout pauses the pieces too, and the ways round with them", async (t) => {
  const b = brouterMock(t);
  b.reply("timeout");
  assert.equal(await elevatorRoute(from(3), to), null);
  b.reply("ok");
  b.at(30_000);
  assert.equal(await bikeRoute({ lat: 52.52, lon: 13.42 }, { lat: 52.53, lon: 13.43 }), null);
  assert.deepEqual(b.calls, ["piece"]);
});

test("BRouter's own no route is still kept a day, and pauses nothing", async (t) => {
  const b = brouterMock(t);
  for (const [i, answer] of ([400, "empty"] as const).entries()) {
    b.reply(answer);
    assert.equal(await elevatorRoute(from(10 + i), to), null);
  }
  assert.equal(b.calls.length, 2);
  b.reply("ok");
  // Another piece at once: no pause.
  b.at(1000);
  assert.equal((await elevatorRoute(from(20), to))?.lengthM, 120);
  // The same two pieces hours later: still "no route", from the day's cache.
  b.at(5 * 3600_000);
  assert.equal(await elevatorRoute(from(10), to), null);
  assert.equal(await elevatorRoute(from(11), to), null);
  assert.equal(b.calls.length, 3);
});

test("during the pause, a route asks for no piece and still comes back, without it", async (t) => {
  const b = brouterMock(t);
  b.reply(503);
  assert.equal(await bikeRoute({ lat: 52.52, lon: 13.42 }, { lat: 52.53, lon: 13.43 }), null);
  const before = b.calls.length;
  b.reply("ok");
  b.at(30_000);
  const res = await GET(new Request("http://localhost/api/elevator-route?from=52.5,13.4&to=52.501,13.401"));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { route: null });
  assert.equal(b.calls.length, before);
});
