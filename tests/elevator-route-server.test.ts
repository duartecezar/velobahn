// The piece from a bike leg to its station's elevator, by BRouter through our server: its own
// daily limit of 100, apart from the ways round cobblestones, and a day's cache per pair of points.
// Made-up points and answers.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { GET } = await import("../app/api/elevator-route/route");
const { elevatorRoute, ELEVATOR_DAILY_LIMIT } = await import("../lib/server/brouter");

const answer = (from: [number, number], to: [number, number]) => ({
  features: [{ geometry: { coordinates: [from, to] }, properties: { "track-length": "120", messages: [], voicehints: [] } }],
});

test("elevator pieces: cached a day per pair, at most 100 asks a day, trekking profile", async (t) => {
  t.mock.method(console, "info", () => {});
  const asked: URL[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input));
    asked.push(url);
    const [a, b] = url.searchParams.get("lonlats")!.split("|").map((p) => p.split(",").map(Number) as [number, number]);
    return Response.json(answer(a, b));
  });
  const from = { lat: 52.5, lon: 13.4 };
  const to = { lat: 52.501, lon: 13.401 };
  const first = await elevatorRoute(from, to);
  assert.equal(first?.lengthM, 120);
  assert.equal(asked[0].searchParams.get("profile"), "trekking");
  // The same pair again: from the cache.
  assert.deepEqual(await elevatorRoute(from, to), first);
  assert.equal(asked.length, 1);
  // Up to the day's limit, then nothing more is asked.
  for (let i = 1; i < ELEVATOR_DAILY_LIMIT; i++) await elevatorRoute({ lat: 52.5 + i * 0.0001, lon: 13.4 }, to);
  assert.equal(asked.length, ELEVATOR_DAILY_LIMIT);
  assert.equal(await elevatorRoute({ lat: 52.6, lon: 13.4 }, to), null);
  assert.equal(asked.length, ELEVATOR_DAILY_LIMIT);
  // Cached pieces still answer past the limit.
  assert.deepEqual(await elevatorRoute(from, to), first);
  // Through the route: points outside Berlin or too far apart are refused before any call.
  for (const q of ["from=52.5,13.4&to=48.1,11.5", "from=52.5,13.4&to=52.52,13.4", "from=x&to=52.5,13.4"]) {
    assert.equal((await GET(new Request(`http://localhost/api/elevator-route?${q}`))).status, 400);
  }
  const ok = await GET(new Request("http://localhost/api/elevator-route?from=52.5,13.4&to=52.501,13.401"));
  assert.deepEqual(await ok.json(), { route: first });
  assert.equal(asked.length, ELEVATOR_DAILY_LIMIT);
});
