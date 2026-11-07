import assert from "node:assert/strict";
import { test } from "node:test";
import { toDepartures } from "../lib/departures";

// ---- Departures

const stopTime = (min: number, extra: Record<string, unknown> = {}, place: Record<string, unknown> = {}) => ({
  routeShortName: "S1",
  headsign: "Somewhere",
  realTime: true,
  place: {
    departure: `2026-01-01T12:${String(min).padStart(2, "0")}:00Z`,
    scheduledDeparture: `2026-01-01T12:${String(min).padStart(2, "0")}:00Z`,
    track: "2",
    ...place,
  },
  ...extra,
});

test("departures: only the asked line, in time order", () => {
  const raw = { stopTimes: [stopTime(20), stopTime(5, { routeShortName: "S2" }), stopTime(10)] };
  const list = toDepartures(raw, "S1");
  assert.deepEqual(
    list.map((d) => d.scheduledTime.slice(14, 16)),
    ["10", "20"],
  );
  assert.equal(list[0].track, "2");
});

test("departures: only the asked direction, when the answer says which", () => {
  const raw = { stopTimes: [stopTime(1, { directionId: "0" }), stopTime(2, { directionId: "1" }), stopTime(3)] };
  assert.deepEqual(
    toDepartures(raw, "S1", "0").map((d) => d.scheduledTime.slice(14, 16)),
    ["01", "03"],
  );
});

test("departures: a cancelled trip, a cancelled stop and a normal one", () => {
  const raw = {
    stopTimes: [
      stopTime(1, { tripCancelled: true }),
      stopTime(2, {}, { cancelled: true }),
      stopTime(3, { cancelled: true }),
      stopTime(4),
    ],
  };
  assert.deepEqual(
    toDepartures(raw, "S1").map((d) => d.cancelled),
    [true, true, true, false],
  );
});

test("departures: a train that doesn't take passengers here is left out, unless cancelled", () => {
  const raw = { stopTimes: [stopTime(1, { pickupDropoffType: "NOT_ALLOWED" }), stopTime(2, { pickupDropoffType: "NOT_ALLOWED", tripCancelled: true })] };
  const list = toDepartures(raw);
  assert.equal(list.length, 1);
  assert.equal(list[0].cancelled, true);
});

test("departures: bikes not allowed is kept, and a broken answer gives none", () => {
  assert.equal(toDepartures({ stopTimes: [stopTime(1, { bikesAllowed: false })] })[0].bikesAllowed, false);
  assert.deepEqual(toDepartures(null), []);
  assert.deepEqual(toDepartures({ stopTimes: [{ routeShortName: "S1" }] }), []);
});

