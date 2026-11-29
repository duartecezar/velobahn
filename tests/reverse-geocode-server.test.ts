// The street address nearest a point, from Transitous's reverse geocode: the nearest match with a
// street, as "Straße Nr, PLZ Ort", counted with address search and kept for a day. Made-up answers.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { GET } = await import("../app/api/reverse-geocode/route");
const { reverseGeocode } = await import("../lib/server/transitous");

const areas = [
  { name: "Deutschland", adminLevel: 2, default: false },
  { name: "Berlin", adminLevel: 4, default: true },
  { name: "Mitte", adminLevel: 9, default: false },
];
const match = (name: string, street: string | undefined, houseNumber: string | undefined, lat: number, lon: number, type = "ADDRESS") => ({
  type,
  name,
  id: "",
  lat,
  lon,
  ...(street ? { street } : {}),
  ...(houseNumber ? { houseNumber } : {}),
  zip: "10115",
  areas,
});

test("reverse geocode: the nearest address with a street, cached, and bad points refused", async (t) => {
  const calls: URL[] = [];
  t.mock.method(console, "info", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url);
    return Response.json([
      match("Musterstraße 9", "Musterstraße", "9", 52.5302, 13.3802),
      match("Beispiel Café", undefined, undefined, 52.53, 13.38, "PLACE"),
      match("Musterstraße 1", "Musterstraße", "1", 52.53001, 13.38001),
    ]);
  });
  assert.deepEqual(await reverseGeocode({ lat: 52.53, lon: 13.38 }), { address: "Musterstraße 1, 10115 Berlin" });
  assert.equal(calls[0].pathname, "/api/v1/reverse-geocode");
  assert.equal(calls[0].searchParams.get("type"), "ADDRESS");
  // About the same point: the cached answer.
  assert.deepEqual(await reverseGeocode({ lat: 52.530004, lon: 13.380004 }), { address: "Musterstraße 1, 10115 Berlin" });
  assert.equal(calls.length, 1);

  const ok = await GET(new Request("http://localhost/api/reverse-geocode?at=52.53,13.38"));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { address: "Musterstraße 1, 10115 Berlin" });
  for (const bad of ["", "?at=north", "?at=95,13"]) {
    assert.equal((await GET(new Request(`http://localhost/api/reverse-geocode${bad}`))).status, 400);
  }
  assert.equal(calls.length, 1);
});

test("reverse geocode: nothing with a street nearby is null", async (t) => {
  t.mock.method(console, "info", () => {});
  t.mock.method(globalThis, "fetch", async () => Response.json([match("Beispiel Park", undefined, undefined, 52.4, 13.2, "PLACE")]));
  assert.deepEqual(await reverseGeocode({ lat: 52.4, lon: 13.2 }), { address: null });
});
