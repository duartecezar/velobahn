// The BVG's warnings on the trip screen (v0.7.0): from the check at Start and the trip's own check
// near each boarding station, never a call of their own. One train's at a time, the same ones never
// twice; the phone says only "Notice for the S41. Details on the screen.", never the operator's text.
// Public stations (S Westend to S+U Gesundbrunnen on the S41); the times, the notice and the bike legs
// are made up.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { DEFAULT_SETTINGS, type Settings } from "../lib/settings";
import type { TrainNotice } from "../lib/train-notices";
import type { TrainCheck } from "../lib/train-status";
import { tripScreen } from "./trip-screen";

const clock = (hhmm: string) => Date.parse(`2027-01-12T${hhmm}:00+01:00`);
const iso = (hhmm: string) => new Date(clock(hhmm)).toISOString();
const START: LonLat = [13.2849, 52.5208];
const WESTEND: LonLat = [13.28476, 52.51814];
const GESUNDBRUNNEN: LonLat = [13.38833, 52.54886];
const MAUERPARK: LonLat = [13.4026, 52.5433];
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });
const train = (line: string, start: string): Leg => ({
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: line,
  headsign: "Ringbahn S41",
  from: station("S Westend", WESTEND),
  to: station("S+U Gesundbrunnen", GESUNDBRUNNEN),
  startTime: iso(start),
  endTime: iso("08:24"),
  durationSec: 18 * 60,
  geometry: [WESTEND, GESUNDBRUNNEN],
  realTime: true,
});
const bike = (from: LonLat, to: LonLat, start: string, end: string, fromName: string, toName: string): Leg => ({
  mode: "BIKE",
  from: station(fromName, from),
  to: station(toName, to),
  startTime: iso(start),
  endTime: iso(end),
  durationSec: (clock(end) - clock(start)) / 1000,
  geometry: [from, to],
  realTime: false,
});
const route = (t: Leg): Itinerary => ({
  startTime: iso("08:00"),
  endTime: iso("08:30"),
  durationSec: 30 * 60,
  transfers: 0,
  legs: [bike(START, WESTEND, "08:00", "08:03", "Spandauer Damm", "S Westend"), t, bike(GESUNDBRUNNEN, MAUERPARK, "08:24", "08:30", "S+U Gesundbrunnen", "Mauerpark")],
});
const S41 = train("S41", "08:06");
const NOTICE: TrainNotice = {
  id: "1",
  summary: "No Stop: S Westend",
  text: "S41: due to construction work the train does not stop at S Westend towards Gesundbrunnen.",
  modified: "2027-01-08T09:00:00.000Z",
};
const SHORT = "Notice for the S41. Details on the screen.";

function setup(t: TestContext, o: { check?: TrainCheck; startNotice?: boolean; settings?: Settings } = {}) {
  return tripScreen(t, {
    itinerary: route(S41),
    destination: { ...station("Mauerpark", MAUERPARK), id: "end", kind: "address" },
    startMs: clock("08:00"),
    settings: o.settings ?? DEFAULT_SETTINGS,
    trainStatus: () => Promise.resolve(o.check ?? { status: "running" }),
    ...(o.startNotice ? { startNotice: { leg: S41, notices: [NOTICE] } } : {}),
  });
}

test("near the boarding station, the BVG's warning: title, summary and when it was updated; the phone says only the short line", async (t) => {
  const screen = setup(t, { check: { status: "running", notices: [NOTICE] } });
  assert.doesNotMatch(screen.text(), /Notice for/);
  await screen.fix(START);
  assert.equal(screen.trainChecks.length, 1, "the trip's own check, no call more");
  const text = screen.text();
  assert.match(text, /Notice for the S41 at S Westend/);
  assert.match(text, /No Stop: S Westend/);
  assert.match(text, /Updated 8 Jan/);
  assert.doesNotMatch(text, /construction work/, "the whole text waits for More");
  assert.deepEqual(screen.spoken.map((s) => s.text).filter((s) => s.startsWith("Notice")), [SHORT]);
  assert.ok(screen.spoken.every((s) => !/construction|No Stop/.test(s.text)), "the operator's words are never spoken");

  await screen.click("More");
  assert.match(screen.text(), /due to construction work the train does not stop at S Westend/);
  await assert.rejects(() => screen.click("More"), /No button: More/);
  await screen.click("OK");
  assert.doesNotMatch(screen.text(), /Notice for/);
});

test("a train without warnings: no banner, nothing said", async (t) => {
  const screen = setup(t);
  await screen.fix(START);
  assert.equal(screen.trainChecks.length, 1);
  assert.doesNotMatch(screen.text(), /Notice for/);
  assert.ok(screen.spoken.every((s) => !s.text.startsWith("Notice")));
});

test("the notice from Start shows at once, is said once, and the trip's check of the same train doesn't bring it back", async (t) => {
  const screen = setup(t, { check: { status: "running", notices: [NOTICE] }, startNotice: true });
  await screen.settle();
  assert.match(screen.text(), /Notice for the S41 at S Westend/);
  assert.equal(screen.spoken.filter((s) => s.text === SHORT).length, 1);
  await screen.click("OK");
  await screen.fix(START);
  assert.equal(screen.trainChecks.length, 1);
  assert.doesNotMatch(screen.text(), /Notice for/);
  assert.equal(screen.spoken.filter((s) => s.text === SHORT).length, 1);
});

test("spoken alerts off: the banner, and nothing said", async (t) => {
  const screen = setup(t, { check: { status: "running", notices: [NOTICE] }, settings: { ...DEFAULT_SETTINGS, spokenAlerts: false } });
  await screen.fix(START);
  assert.match(screen.text(), /Notice for the S41 at S Westend/);
  assert.ok(screen.spoken.every((s) => !s.text.startsWith("Notice")));
});

test("a new route without that train: its notice goes with it", async (t) => {
  const screen = setup(t, { check: { status: "running", notices: [NOTICE] } });
  await screen.fix(START);
  assert.match(screen.text(), /Notice for the S41/);
  screen.route(route(train("S42", "08:09")));
  await screen.settle();
  assert.doesNotMatch(screen.text(), /Notice for the S41/);
});

// v0.7.1: the bus that replaces the train, in the same place, one at a time.
const BUS_SAID = "Replacement bus instead of the S41.";

test("near the boarding station, a replacement bus: the banner says so and that bikes may not be allowed; the phone says the short line", async (t) => {
  const screen = setup(t, { check: { status: "unknown", replacementBus: true } });
  await screen.fix(START);
  assert.equal(screen.trainChecks.length, 1, "the trip's own check, no call more");
  const text = screen.text();
  assert.match(text, /Replacement bus instead of the S41\./);
  assert.match(text, /Bikes may not be allowed\./);
  assert.doesNotMatch(text, /Notice for/);
  assert.doesNotMatch(text, /cancelled/i, "a replacement bus is not a cancellation");
  assert.deepEqual(screen.spoken.map((s) => s.text).filter((s) => s.startsWith("Replacement")), [BUS_SAID]);
  await assert.rejects(() => screen.click("More"), /No button: More/);
  await screen.click("OK");
  assert.doesNotMatch(screen.text(), /Replacement bus/);
});

test("a replacement bus from Start: shown at once, said once, not again by the trip's check", async (t) => {
  const screen = tripScreen(t, {
    itinerary: route(S41),
    destination: { ...station("Mauerpark", MAUERPARK), id: "end", kind: "address" },
    startMs: clock("08:00"),
    settings: DEFAULT_SETTINGS,
    trainStatus: () => Promise.resolve({ status: "unknown", replacementBus: true }),
    startNotice: { leg: S41, notices: [], replacementBus: true },
  });
  await screen.settle();
  assert.match(screen.text(), /Replacement bus instead of the S41\./);
  assert.equal(screen.spoken.filter((s) => s.text === BUS_SAID).length, 1);
  await screen.click("OK");
  await screen.fix(START);
  assert.doesNotMatch(screen.text(), /Replacement bus/);
  assert.equal(screen.spoken.filter((s) => s.text === BUS_SAID).length, 1);
});

test("a replacement bus with spoken alerts off: the banner, and nothing said", async (t) => {
  const quiet = setup(t, { check: { status: "unknown", replacementBus: true }, settings: { ...DEFAULT_SETTINGS, spokenAlerts: false } });
  await quiet.fix(START);
  assert.match(quiet.text(), /Replacement bus instead of the S41\./);
  assert.ok(quiet.spoken.every((s) => !s.text.startsWith("Replacement")));
});
