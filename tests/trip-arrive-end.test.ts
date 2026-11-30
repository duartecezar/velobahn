// Ending a trip (owner, 2026-11-30): arriving while paused ends it there, at that time; End away from the
// destination asks first; and the arrival shows how early or late it is against the plan at Start.
// Made-up places and times.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { finishLog, pauseLog, startLog } from "../lib/history";
import { arrivalDelta, atDestinationPaused, endNeedsConfirm } from "../lib/trip";
import { plannedArrivalMs } from "../lib/trip-pause";
import { tripScreen } from "./trip-screen";

const T0 = Date.parse("2026-12-07T10:00:00+01:00");
const min = (m: number) => T0 + m * 60_000;
// Going east along one line of latitude, about 68 m per 0.001° of longitude.
const LAT = 52.5;
const at = (lon: number, dLat = 0): LonLat => [lon, LAT + dLat];
const START = at(13.0);
const END = at(13.03);
const ride: Itinerary = {
  startTime: new Date(T0).toISOString(),
  endTime: new Date(min(10)).toISOString(),
  durationSec: 600,
  transfers: 0,
  legs: [
    {
      mode: "BIKE",
      from: { name: "Office", lat: LAT, lon: 13.0 },
      to: { name: "Musterstraße 1", lat: LAT, lon: 13.03 },
      startTime: new Date(T0).toISOString(),
      endTime: new Date(min(10)).toISOString(),
      durationSec: 600,
      geometry: [START, END],
      realTime: false,
    },
  ],
};
const destination = { name: "Musterstraße 1", lat: LAT, lon: 13.03, id: "end", kind: "address" as const };
const setup = (t: TestContext, plannedArrival?: number) =>
  tripScreen(t, { itinerary: ride, destination, startMs: T0, ...(plannedArrival !== undefined ? { plannedArrivalMs: plannedArrival } : {}) });

test("paused: within 50 m of the destination with a good fix, whatever the route", () => {
  assert.equal(atDestinationPaused(END, at(13.03, 0.0004), 10), true, "45 m off, in a park");
  assert.equal(atDestinationPaused(END, at(13.03, 0.0005), 10), false, "55 m");
  assert.equal(atDestinationPaused(END, at(13.03, 0.0001), 80), null, "too poor to tell");
  assert.equal(atDestinationPaused(END, END, 10, 12), false, "passing on a train");
});

test("trip screen: paused and walking to the destination, the trip ends there after 10 s, at the time reached", async (t) => {
  const h = setup(t);
  await h.fix(at(13.01), 8, 4);
  await h.click("Pause trip");
  await h.at(min(12));
  await h.fix(at(13.02, 0.0006), 8, 1.2);
  // In a park 45 m from the pin, off any route.
  await h.at(min(14));
  await h.fix(at(13.03, 0.0004), 8, 0);
  const reached = Date.now();
  await h.fix(at(13.03, 0.0004), 30, 0);
  await h.at(reached + 9_000);
  assert.deepEqual(h.arrived, [], "not yet: 10 s");
  await h.at(reached + 10_500);
  assert.deepEqual(h.arrived, [{ atMs: reached }]);
});

test("trip screen: paused, an imprecise fix says nothing, and walking away starts again", async (t) => {
  const h = setup(t);
  await h.fix(at(13.01), 8, 4);
  await h.click("Pause trip");
  await h.fix(at(13.03, 0.0001), 120, 0);
  await h.at(min(1));
  assert.deepEqual(h.arrived, []);
  await h.fix(at(13.03, 0.0002), 8, 0);
  await h.at(min(1) + 6_000);
  await h.fix(at(13.03, 0.0012), 8, 1);
  await h.at(min(1) + 20_000);
  assert.deepEqual(h.arrived, []);
  // Riding on, not paused, the usual rule: 30 m, 5 s.
  await h.click("Resume");
  await h.fix(at(13.0298), 8, 3);
  await h.at(min(1) + 26_000);
  assert.deepEqual(h.arrived, [undefined]);
});

test("a trip that arrived while paused counts until then, its pause left out", () => {
  let log = startLog("Office", "Musterstraße 1", T0);
  log = { ...log, bikeM: 1200 };
  log = pauseLog(log, min(8));
  const record = finishLog(log, min(20), true, "x")!;
  assert.equal(record.endedAt, new Date(min(20)).toISOString());
  assert.equal(record.pausedMin, 12);
  assert.equal(record.arrived, true);
});

test("End: at once within 100 m of the destination, otherwise asked first; unknown is asked too", () => {
  assert.equal(endNeedsConfirm(at(13.0288), END), false, "80 m");
  assert.equal(endNeedsConfirm(at(13.028), END), true, "136 m");
  assert.equal(endNeedsConfirm(null, END), true);
});

test("trip screen: End away from the destination asks; Keep going, then End now; near it, at once", async (t) => {
  const h = setup(t);
  await h.fix(at(13.01), 8, 4);
  await h.click("End");
  assert.equal(h.ended(), 0);
  assert.match(h.text(), /End the trip here\? 1\.4 km from Musterstraße 1/);
  await h.click("Keep going");
  assert.doesNotMatch(h.text(), /End the trip here/);
  // Paused, the banner's End asks the same.
  await h.click("Pause trip");
  const ends = () => h.text().match(/\bEnd\b/g)?.length;
  assert.equal(ends(), 1);
  await h.click("End");
  assert.match(h.text(), /End the trip here\?/);
  await h.click("End now");
  assert.equal(h.ended(), 1);
});

test("trip screen: End within 100 m of the destination ends at once", async (t) => {
  const h = setup(t);
  await h.fix(at(13.0288), 8, 4);
  await h.click("End");
  assert.equal(h.ended(), 1);
  assert.doesNotMatch(h.text(), /End the trip here/);
});

test("arrival against the plan at Start: −N min a minute or more early, +N min a minute or more late, nothing on time", () => {
  const planned = min(30);
  assert.deepEqual(arrivalDelta(min(28), planned), { kind: "early", text: "−2 min" });
  assert.deepEqual(arrivalDelta(min(33.5), planned), { kind: "late", text: "+3 min" });
  assert.equal(arrivalDelta(min(30.9), planned), null);
  assert.equal(arrivalDelta(min(29.1), planned), null);
  assert.deepEqual(arrivalDelta(min(29), planned), { kind: "early", text: "−1 min" });
});

test("the arrival planned at Start: a train's time stays; a ride alone started later arrives as much later", () => {
  assert.equal(plannedArrivalMs(ride, T0), min(10));
  assert.equal(plannedArrivalMs(ride, min(4)), min(14));
  const withTrain = { ...ride, legs: [...ride.legs, { ...ride.legs[0], mode: "TRANSIT" as const }] };
  assert.equal(plannedArrivalMs(withTrain, min(4)), min(10));
});

test("trip screen: the arrival shows −2 min early, and nothing on time", async (t) => {
  const early = setup(t, min(12));
  await early.fix(at(13.0), 8, 4);
  assert.match(early.text(), /arrival · −2 min/);
});

test("trip screen: on time, the arrival alone", async (t) => {
  const h = setup(t);
  await h.fix(at(13.0), 8, 4);
  assert.match(h.text(), /\d\d:\d\d arrival 10 min/);
});
