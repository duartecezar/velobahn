// BUG-084 (found by the design review of v0.9.1, 2026-12-31): waiting at S Westend for the S42 with
// its replacement-bus warning still open (OK never tapped), the BVG then said the S42 is cancelled.
// With no other train to S Halensee, the red banner said "Your S42 is cancelled. Tap New route." and
// still "Train in 4 min" and "Board at the front" under it. With another train offered instead, that
// train got the S42's boarding advice. Now the cancellation and New route are the whole banner, and
// boarding advice comes only from our own running train. FEAT-004's recorded answer at Start; the
// train offered instead is made up. Public stations only.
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
const instead: OtherTrain = {
  line: "S41",
  mode: "SUBURBAN",
  headsign: "Ringbahn S41",
  time: iso("10:07"),
  scheduledTime: iso("10:07"),
  arrival: iso("10:11"),
  track: "3",
  cancelled: false,
};

const walk = (node: any, visit: (n: any) => void): void => {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  visit(node);
  walk(node.props?.children, visit);
};
const textOf = (node: any): string =>
  node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : Array.isArray(node) ? node.map(textOf).join("") : textOf(node.props?.children);

function banner(screen: ReturnType<typeof tripScreen>) {
  let found: any = null;
  walk(screen.tree(), (n) => {
    if (n.type === "section" && String(n.props.className).startsWith("trip-banner")) found = n;
  });
  const has = (className: string) => {
    let hit: any = null;
    walk(found, (n) => void (String(n.props?.className ?? "").split(" ").includes(className) && (hit ??= n)));
    return hit;
  };
  return { className: String(found.props.className), text: textOf(found), has };
}

async function waiting(t: TestContext, trains: OtherTrain[], later: TrainCheck) {
  const bus = (await checkOnBoard(t, FIXTURE, { station: "S Westend", line: "S42", time: iso("10:02"), headsign: "S Halensee", product: "suburban" })).check;
  const screen = tripScreen(t, {
    itinerary: route,
    destination: { ...station("Lietzensee", LIETZENSEE), id: "end", kind: "address" },
    startMs: berlin("09:55"),
    trains,
    settings: { ...DEFAULT_SETTINGS, spokenAlerts: false },
    trainStatus: () => Promise.resolve(later),
    startNotice: noticesOfCheck(S42, bus)!,
  });
  assert.match(banner(screen).text, /Replacement bus instead of the S42/, "the warning open, OK never tapped");
  await screen.at(berlin("09:58"));
  await screen.fix(WESTEND, 10, 0);
  assert.equal(screen.trainChecks.length, 1, "the S42 asked about near its station");
  return screen;
}

test("BUG-084: the S42 cancelled, no train instead: the cancellation and New route only; no countdown, platform, boarding advice or pulse", async (t) => {
  const screen = await waiting(t, [], { status: "cancelled" });
  const b = banner(screen);
  assert.match(b.className, /moment-cancelled/);
  assert.doesNotMatch(b.className, /pulse/);
  assert.match(b.text, /^Your .* is cancelled\. Tap New route\./, "the cancellation, with New route");
  assert.doesNotMatch(b.text, /Train in|Train arriving|Train due/);
  assert.doesNotMatch(b.text, /Board at|front/i);
  assert.equal(b.has("trip-platform"), null);
  assert.equal(b.has("trip-instruction"), null, "no instruction for a train that won't come");
  assert.doesNotMatch(b.text, /Replacement bus/, "the bus warning went with the cancellation");
});

test("BUG-084: the S42 cancelled, an S41 offered instead: its badge, time and platform, never the S42's boarding advice", async (t) => {
  const screen = await waiting(t, [instead], { status: "cancelled" });
  const b = banner(screen);
  assert.match(b.className, /moment-cancelled/);
  assert.match(b.text, /S41/);
  assert.match(b.text, /Train in \d+ min/);
  assert.ok(b.has("trip-platform"), "the S41's platform");
  let track = "";
  walk(b.has("trip-platform"), (n) => void (n.props?.platform?.track && (track = n.props.platform.track)));
  assert.equal(track, "3", "the S41's own platform, not the S42's");
  assert.doesNotMatch(b.text, /Board at|front/i, "the S42's advice was worked out for the S42");
});

test("BUG-084: control: the S42 found running keeps its own platform and boarding advice", async (t) => {
  const screen = await waiting(t, [], { status: "running", platform: "1" });
  const b = banner(screen);
  assert.match(b.text, /Train in \d+ min/);
  assert.match(b.text, /Board at the front/);
  assert.ok(b.has("trip-platform"));
});
