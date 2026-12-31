// FEAT-005 (v0.9.0, design decision D1): the rider learns about the replacement bus before boarding.
// FEAT-004's recorded answer (S42 at S Westend, Sat 9 Jan 2027, 10:02, a bus instead of the train) is
// put above Start on the opened card, before any leg is opened, and in trip mode the waiting banner
// says where to look and when it was planned instead of "Train in" and "Take the S42". The S41 on the
// same board, an unknown answer and a new route without the S42 change nothing. Nothing is asked more.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg } from "../../lib/contract";
import type { LonLat } from "../../lib/geo";
import { DEFAULT_SETTINGS } from "../../lib/settings";
import { noticesOfCheck } from "../../lib/train-notices";
import type { TrainCheck } from "../../lib/train-status";
import { componentHarness } from "../component-harness";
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

const sbahn = (line: string, at: string, headsign: string): Leg => ({
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: line,
  headsign,
  from: { ...station("S Westend", WESTEND), stopId: "de-VBB_900026207" },
  to: station("S Halensee", HALENSEE),
  startTime: iso(at),
  endTime: iso(at === "10:02" ? "10:06" : "10:08"),
  durationSec: 4 * 60,
  geometry: [WESTEND, HALENSEE],
  realTime: true,
  boardAt: "front",
});
const S42 = sbahn("S42", "10:02", "Ringbahn S42");
const S41 = sbahn("S41", "10:02", "Ringbahn S41");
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
const route = (train: Leg): Itinerary => ({
  startTime: iso("09:55"),
  endTime: iso("10:12"),
  durationSec: 17 * 60,
  transfers: 0,
  legs: [bike(START, WESTEND, "09:55", "09:58", "Spandauer Damm", "S Westend"), train, bike(HALENSEE, LIETZENSEE, "10:06", "10:12", "S Halensee", "Lietzensee")],
});

/** The recorded board's answer for a train at S Westend, as our server gives it. */
async function recorded(t: TestContext, line: string, headsign: string): Promise<TrainCheck> {
  return (await checkOnBoard(t, FIXTURE, { station: "S Westend", line, time: iso("10:02"), headsign, product: "suburban" })).check;
}

// --- The opened card (the platform view) ---------------------------------------------------------

const walk = (node: any, visit: (n: any) => void): void => {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  visit(node);
  walk(node.props?.children, visit);
};
const textOf = (node: any): string =>
  node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : Array.isArray(node) ? node.map(textOf).join("") : textOf(node.props?.children);

async function openedCard(check: TrainCheck, train: Leg) {
  const asked: string[] = [];
  const host = componentHarness("ItineraryList", "ItineraryList", {
    "./PlatformBadge": { PlatformBadge: "PlatformBadge" },
    "@/lib/api-client": {
      trainStatus: async (leg: Leg, purpose: string) => (asked.push(`${leg.lineName}:${purpose}`), check),
      departures: async () => ({ departures: [] }),
      askOtherTrains: async () => [],
    },
  });
  const props = { itineraries: [route(train)], selected: 0, open: 0, onOpen() {}, onStart() {}, onNewRoute() {}, onFocusLeg() {}, ticket: "none", avoid: [], elevators: "any", onOpenSettings() {} };
  host.render(props);
  for (let i = 0; i < 4; i++) await Promise.resolve();
  const tree = host.render(props);
  // The opened card's own parts, in order, before any leg is opened.
  let parts: any[] = [];
  walk(tree, (n) => {
    if (n.type === "li" && String(n.props.className).startsWith("itinerary")) parts = [n.props.children].flat(3).filter((c) => c && typeof c === "object");
  });
  const notes = parts.filter((p) => p.props?.className === "replacement-note");
  const start = parts.find((p) => p.type?.name === "StartButton");
  const startButton = start.type(start.props);
  const legDetail = (() => {
    let found: any = null;
    walk(tree, (n) => {
      if (n.props?.leg === train && n.type?.name === "LegDetail") found = n;
    });
    return found.type(found.props);
  })();
  return { asked, parts, notes, start, startButton, legDetail };
}

test("FEAT-005: the opened card says the S42 is replaced by a bus right above Start, before any leg is opened; Start stays", async (t) => {
  const check = await recorded(t, "S42", "S Halensee");
  assert.equal(check.replacementBus, true, "FEAT-004's answer");
  const card = await openedCard(check, S42);
  assert.deepEqual(card.asked, ["S42:platform"], "the card's one question, no call more");
  assert.equal(card.notes.length, 1);
  assert.deepEqual(card.notes.map(textOf), ["Replacement bus instead of the S42.Bikes may not be allowed."]);
  assert.ok(card.parts.indexOf(card.notes[0]) < card.parts.indexOf(card.start), "the warning comes before Start");
  assert.equal(card.startButton.props.disabled, false, "Start is still there to tap");
  assert.match(textOf(card.startButton), /Start/);
  assert.equal(card.startButton.props["aria-describedby"], card.notes[0].props.id);
  // The leg itself: no platform and no boarding advice, which were the train's.
  let badges = 0;
  walk(card.legDetail, (n) => void (n.type === "PlatformBadge" && badges++));
  assert.equal(badges, 0);
  assert.doesNotMatch(textOf(card.legDetail), /front|Board/i);
});

test("FEAT-005: the S41 on the same board, and an unknown answer, add nothing above Start", async (t) => {
  const s41 = await openedCard(await recorded(t, "S41", "Ringbahn S41"), S41);
  assert.equal(s41.notes.length, 0);
  assert.equal(s41.startButton.props["aria-describedby"], undefined);
  let badges = 0;
  walk(s41.legDetail, (n) => void (n.type === "PlatformBadge" && badges++));
  assert.equal(badges, 1, "the S41's platform, from the same answer");
  const unknown = await openedCard({ status: "unknown" }, S42);
  assert.equal(unknown.notes.length, 0, "no train found is never taken for a bus");
});

// --- Trip mode (the Start view) ------------------------------------------------------------------

function trip(t: TestContext, check: TrainCheck, startNotice = noticesOfCheck(S42, check)) {
  return tripScreen(t, {
    itinerary: route(S42),
    destination: { ...station("Lietzensee", LIETZENSEE), id: "end", kind: "address" },
    startMs: berlin("09:55"),
    settings: { ...DEFAULT_SETTINGS, spokenAlerts: false },
    // The S42's recorded answer; any other train runs.
    trainStatus: (leg: Leg) => Promise.resolve(leg.lineName === "S42" ? check : { status: "running" }),
    ...(startNotice ? { startNotice } : {}),
  });
}

function banner(screen: ReturnType<typeof tripScreen>) {
  let found: any = null;
  walk(screen.tree(), (n) => {
    if (n.type === "section" && String(n.props.className).startsWith("trip-banner")) found = n;
  });
  let platform = false;
  walk(found, (n) => void (n.props?.className === "trip-platform" && (platform = true)));
  return { className: String(found.props.className), text: textOf(found), platform };
}

test("FEAT-005: waiting for the replaced S42: 'Check at S Westend', planned 10:02; no countdown, platform, advice, pulse or 'Take the S42'; OK keeps it", async (t) => {
  const check = await recorded(t, "S42", "S Halensee");
  const screen = trip(t, check);
  const said: string[] = [];
  const hear = () => said.push(screen.announced());
  await screen.at(berlin("09:58"));
  await screen.fix(WESTEND, 10, 0);
  hear();
  let b = banner(screen);
  assert.match(b.className, /moment-waiting/, "the blue waiting banner");
  assert.match(b.text, /Check at S Westend/);
  assert.match(b.text, /Planned 10:02 · S42/);
  assert.match(b.text, /Replacement bus instead of the S42\./);
  assert.match(b.text, /Bikes may not be allowed\./);
  assert.doesNotMatch(b.text, /Train in|Train arriving|Train due/);
  assert.equal(b.platform, false);
  assert.doesNotMatch(b.className, /pulse/);
  await screen.click("OK");
  hear();
  b = banner(screen);
  assert.doesNotMatch(b.text, /Replacement bus/, "the warning dismissed once");
  assert.match(b.text, /Check at S Westend/, "the neutral headline stays");
  assert.match(b.text, /Planned 10:02 · S42/);
  for (const at of ["09:59", "10:01", "10:02"]) {
    await screen.at(berlin(at));
    await screen.fix(WESTEND, 10, 0);
    hear();
    b = banner(screen);
    assert.match(b.text, /Check at S Westend/, at);
    assert.doesNotMatch(b.text, /Train|Take the/, at);
    assert.doesNotMatch(b.className, /pulse/, at);
    assert.equal(b.platform, false, at);
  }
  assert.ok(said.every((s) => !/Take the S42|Platform/.test(s)), said.join(" | "));
  assert.ok(said.some((s) => /Check at Westend|Check at S Westend/.test(s)), said.join(" | "));
  assert.equal(screen.trainChecks.length, 1, "the trip's own check near the station, as before; no call more");
});

test("FEAT-005: the S41 control and an unknown answer: waiting says 'Train in' as before", async (t) => {
  const s41 = tripScreen(t, {
    itinerary: route(S41),
    destination: { ...station("Lietzensee", LIETZENSEE), id: "end", kind: "address" },
    startMs: berlin("09:55"),
    settings: { ...DEFAULT_SETTINGS, spokenAlerts: false },
    trainStatus: () => Promise.resolve({ status: "running", platform: "2" }),
  });
  await s41.at(berlin("09:58"));
  await s41.fix(WESTEND, 10, 0);
  assert.match(banner(s41).text, /Train in 4 min/);
  assert.doesNotMatch(banner(s41).text, /Check at/);
});

test("FEAT-005: an unknown answer with no bus flag adds nothing", async (t) => {
  const screen = trip(t, { status: "unknown" }, null as never);
  await screen.at(berlin("09:58"));
  await screen.fix(WESTEND, 10, 0);
  assert.match(banner(screen).text, /Train in 4 min/);
  assert.doesNotMatch(banner(screen).text, /Check at|Replacement/);
});

test("FEAT-005: a new route without the S42 forgets the bus", async (t) => {
  const check = await recorded(t, "S42", "S Halensee");
  const screen = trip(t, check);
  await screen.at(berlin("09:58"));
  await screen.fix(WESTEND, 10, 0);
  assert.match(banner(screen).text, /Check at S Westend/);
  screen.route(route({ ...S41, startTime: iso("10:07"), endTime: iso("10:11") }));
  await screen.fix(WESTEND, 10, 0);
  assert.doesNotMatch(banner(screen).text, /Check at|Replacement/);
  assert.match(banner(screen).text, /Train in/);
});

test("FEAT-005: a new route without the S42 clears it: a later route with the same S42 again isn't 'Check at' from that memory", async (t) => {
  const check = await recorded(t, "S42", "S Halensee");
  const screen = trip(t, check);
  await screen.at(berlin("09:58"));
  await screen.fix(WESTEND, 10, 0);
  assert.match(banner(screen).text, /Check at S Westend/);
  screen.route(route({ ...S41, startTime: iso("10:07"), endTime: iso("10:11") }));
  await screen.fix(WESTEND, 10, 0);
  screen.route(route(S42));
  await screen.fix(WESTEND, 10, 0);
  assert.doesNotMatch(banner(screen).text, /Check at/, "forgotten with the route that left it out");
});

test("FEAT-005: the trip's own check finding the S42 running after all supersedes the bus from Start", async (t) => {
  const check = await recorded(t, "S42", "S Halensee");
  const screen = tripScreen(t, {
    itinerary: route(S42),
    destination: { ...station("Lietzensee", LIETZENSEE), id: "end", kind: "address" },
    startMs: berlin("09:55"),
    settings: { ...DEFAULT_SETTINGS, spokenAlerts: false },
    trainStatus: () => Promise.resolve({ status: "running", platform: "1" }),
    startNotice: noticesOfCheck(S42, check)!,
  });
  await screen.click("OK");
  await screen.at(berlin("09:58"));
  await screen.fix(WESTEND, 10, 0);
  assert.equal(screen.trainChecks.length, 1);
  assert.match(banner(screen).text, /Train in 4 min/);
  assert.doesNotMatch(banner(screen).text, /Check at/);
});
