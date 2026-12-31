import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg, OtherTrain } from "../../lib/contract";
import type { LonLat } from "../../lib/geo";
import { DEFAULT_SETTINGS } from "../../lib/settings";
import { noticesOfCheck } from "../../lib/train-notices";
import type { TrainCheck } from "../../lib/train-status";
import { tripScreen } from "../trip-screen";
import { checkOnBoard } from "./bvg-replay";

const FIXTURE = "bvg-board-westend-sbahn-bus-2027-01-09";
const berlin = (hhmm: string) => Date.parse(`2027-01-09T${hhmm}:00+01:00`);
const iso = (hhmm: string) => new Date(berlin(hhmm)).toISOString();
const START: LonLat = [13.2849, 52.5208];
const WESTEND: LonLat = [13.28476, 52.51814];
const HALENSEE: LonLat = [13.29027, 52.49642];
const LIETZENSEE: LonLat = [13.2955, 52.505];
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });

const S42: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S42",
  headsign: "Ringbahn S42",
  from: { ...station("S Westend", WESTEND), stopId: "de-VBB_900026207" },
  to: station("S Halensee", HALENSEE),
  startTime: iso("10:02"),
  endTime: iso("10:06"),
  durationSec: 4 * 60,
  geometry: [WESTEND, HALENSEE],
  realTime: true,
  boardAt: "front",
};
const bike = (from: LonLat, to: LonLat, start: string, end: string, fromName: string, toName: string): Leg => ({
  mode: "BIKE",
  from: station(fromName, from),
  to: station(toName, to),
  startTime: iso(start),
  endTime: iso(end),
  durationSec: (berlin(end) - berlin(start)) / 1000,
  geometry: [from, to],
  realTime: false,
});
const route: Itinerary = {
  startTime: iso("09:55"),
  endTime: iso("10:12"),
  durationSec: 17 * 60,
  transfers: 0,
  legs: [bike(START, WESTEND, "09:55", "09:58", "Spandauer Damm", "S Westend"), S42, bike(HALENSEE, LIETZENSEE, "10:06", "10:12", "S Halensee", "Lietzensee")],
};

test("BUG-088: a cancellation with a notice never speaks the notice over the cancellation", async (t) => {
  const { check } = await checkOnBoard(t, FIXTURE, { station: "S Westend", line: "S42", time: S42.startTime, product: "suburban" });
  assert.equal(check.replacementBus, true);
  const screen = tripScreen(t, {
    itinerary: route,
    destination: { ...station("S Halensee", HALENSEE), id: "end", kind: "address" },
    startMs: berlin("09:58"), settings: DEFAULT_SETTINGS,
    startNotice: noticesOfCheck(S42, check) ?? undefined,
    trainStatus: async () => ({ status: "cancelled", notices: [{ summary: "Service interrupted", text: "Service interrupted" }] }),
  });
  await screen.fix(WESTEND);
  assert.match(screen.announced("alert"), /cancelled/);
  assert.equal(screen.spoken.some((s) => s.text.startsWith("Notice for")), false);
});
