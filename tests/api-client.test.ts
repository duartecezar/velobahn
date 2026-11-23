import assert from "node:assert/strict";
import { test } from "node:test";
import { bikeRoute, stationDepartures } from "../lib/api-client";

test("cancelled station and bike requests do not start a fetch", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("{}"));
  const controller = new AbortController();
  controller.abort();
  const at = { lat: 52.5, lon: 13.4 };
  assert.equal(await stationDepartures(at, controller.signal), null);
  assert.equal(await bikeRoute(at, at, controller.signal), null);
  assert.equal(fetch.mock.callCount(), 0);
});
