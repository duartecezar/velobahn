// During a trip, the elevators ahead (v0.5.2): waiting for the train or on it, in Required or
// Preferred, the stations ahead are checked again (DB FaSta, through our server) at boarding and
// every 5 minutes, never while paused. One gone out of service: a banner and New route, never a new
// route by itself. Public stations (S+U Alexanderplatz to S Karlshorst on the S3); the times, the
// trains and the bike legs are made up.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg, StationCheck, StationLeg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { DEFAULT_SETTINGS, withElevatorMode, type ElevatorMode } from "../lib/settings";
import { tripScreen } from "./trip-screen";

const clock = (hhmmss: string) => Date.parse(`2026-12-07T${hhmmss}+01:00`);
const iso = (hhmmss: string) => new Date(clock(hhmmss)).toISOString();
const ALEXANDERPLATZ: LonLat = [13.411267, 52.521508];
const OSTKREUZ: LonLat = [13.469221, 52.503116];
const KARLSHORST: LonLat = [13.525853, 52.481111];
const START: LonLat = [13.392, 52.521];
const END: LonLat = [13.536, 52.474];
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });
const checked = (name: string, [lon, lat]: LonLat) => ({ station: name, lat, lon });
const s3: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S3",
  headsign: "Erkner",
  from: station("S+U Alexanderplatz", ALEXANDERPLATZ),
  to: { ...station("S Karlshorst", KARLSHORST), track: "3" },
  startTime: iso("15:28:00"),
  endTime: iso("15:45:00"),
  durationSec: 17 * 60,
  geometry: [ALEXANDERPLATZ, OSTKREUZ, KARLSHORST],
  realTime: true,
};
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
const alight = (out: boolean): StationCheck => ({
  kind: "alight",
  ...checked("S Karlshorst", KARLSHORST),
  platform: "3",
  access: out ? "stairs" : "elevator",
  ...(out ? { outOfService: [{ lat: 52.48117, lon: 13.525776, status: "Wartungsarbeiten" }] } : {}),
});
const itinerary: Itinerary = {
  startTime: iso("15:20:00"),
  endTime: iso("15:54:00"),
  durationSec: 34 * 60,
  transfers: 0,
  legs: [bike(START, ALEXANDERPLATZ, "15:20:00", "15:26:00", "Office", "S+U Alexanderplatz"), s3, bike(KARLSHORST, END, "15:45:00", "15:54:00", "S Karlshorst", "Musterstraße 1")],
  stations: [{ kind: "board", ...checked("S+U Alexanderplatz", ALEXANDERPLATZ), platform: "2", access: "elevator" }, alight(false)],
};
const IN_STATION: LonLat = [13.4112, 52.5216];
const BETWEEN: LonLat = [13.44, 52.512];

function setup(t: TestContext, mode: ElevatorMode, answer: (legs: StationLeg[]) => StationCheck[] | null) {
  const screen = tripScreen(t, {
    itinerary,
    destination: { ...station("Musterstraße 1", END), id: "end", kind: "address" },
    startMs: clock("15:20:00"),
    settings: withElevatorMode(DEFAULT_SETTINGS, mode),
    elevatorStatus: (legs) => Promise.resolve(answer(legs)),
  });
  return { ...screen, at: (hhmmss: string) => screen.at(clock(hhmmss)) };
}

test("on the train: checked at boarding, then every 5 min; out at the get-off station, a banner and New route", async (t) => {
  let out = false;
  const h = setup(t, "preferred", () => [{ kind: "board", ...checked("S+U Alexanderplatz", ALEXANDERPLATZ), access: "elevator" }, alight(out)]);
  await h.fix([13.4, 52.5212], 10, 4);
  await h.at("15:26:30");
  await h.fix(IN_STATION, 15, 0);
  assert.match(h.text(), /Train in 2 min/);
  assert.equal(h.liftChecks.length, 0, "riding there: nothing; waiting: in 5 min");
  // Off on the S3: checked at once, from the train on.
  await h.at("15:29:00");
  await h.fix(BETWEEN, 15, 12);
  assert.match(h.text(), /Get off at S Karlshorst/);
  assert.equal(h.liftChecks.length, 1);
  assert.deepEqual(h.liftChecks[0].legs.map((l) => [l.mode, l.from.name, l.to.name]), [
    ["TRANSIT", "S+U Alexanderplatz", "S Karlshorst"],
    ["BIKE", "S Karlshorst", "Musterstraße 1"],
  ]);
  assert.doesNotMatch(h.text(), /out of service|New route/);
  // 5 min later it has gone out of service.
  out = true;
  await h.at("15:34:00");
  assert.equal(h.liftChecks.length, 2);
  const screen = h.text();
  assert.match(screen, /⚠️ Elevator out of service at S Karlshorst \(Platform 3\)/);
  assert.match(screen, /New route/);
  assert.deepEqual(h.outOnMap.at(-1), [{ lat: 52.48117, lon: 13.525776, status: "Wartungsarbeiten" }]);
  // Working again at the next check: the banner goes.
  out = false;
  await h.at("15:39:00");
  assert.equal(h.liftChecks.length, 3);
  assert.doesNotMatch(h.text(), /out of service/);
});

test("waiting on the platform: every 5 min; paused, never", async (t) => {
  const h = setup(t, "required", () => [alight(true)]);
  await h.fix([13.4, 52.5212], 10, 4);
  await h.at("15:22:00");
  await h.fix(IN_STATION, 15, 0);
  assert.match(h.text(), /Train in 6 min/);
  await h.at("15:27:00");
  assert.equal(h.liftChecks.length, 1);
  assert.match(h.text(), /⚠️ Elevator out of service at S Karlshorst/);
  await h.click("Pause trip");
  await h.at("15:40:00");
  assert.equal(h.liftChecks.length, 1, "paused: nothing asked");
});

test("Doesn't matter: nothing checked on the way", async (t) => {
  const any = setup(t, "any", () => [alight(true)]);
  await any.fix([13.4, 52.5212], 10, 4);
  await any.at("15:27:00");
  await any.fix(IN_STATION, 15, 0);
  await any.at("15:29:00");
  await any.fix(BETWEEN, 15, 12);
  await any.at("15:40:00");
  assert.equal(any.liftChecks.length, 0);
});

test("no FaSta (no keys, its limit, trouble): the trip goes on as before, nothing shown", async (t) => {
  const h = setup(t, "required", () => null);
  await h.fix([13.4, 52.5212], 10, 4);
  await h.at("15:27:00");
  await h.fix(IN_STATION, 15, 0);
  await h.at("15:29:00");
  await h.fix(BETWEEN, 15, 12);
  assert.equal(h.liftChecks.length, 1);
  assert.doesNotMatch(h.text(), /out of service|New route/);
});

test("out of service already when the route was found: said at Start, not again on the way", async (t) => {
  const h = tripScreen(t, {
    itinerary: { ...itinerary, stations: [itinerary.stations![0], alight(true)] },
    destination: { ...station("Musterstraße 1", END), id: "end", kind: "address" },
    startMs: clock("15:20:00"),
    settings: withElevatorMode(DEFAULT_SETTINGS, "preferred"),
    elevatorStatus: () => Promise.resolve([alight(true)]),
  });
  await h.fix([13.4, 52.5212], 10, 4);
  assert.match(h.text(), /⚠️ Elevator out of service at S Karlshorst \(Platform 3\)/, "the Start line");
  await h.at(clock("15:29:00"));
  await h.fix(BETWEEN, 15, 12);
  assert.equal(h.liftChecks.length, 1);
  assert.doesNotMatch(h.text(), /out of service|New route/);
});


for (const action of ["pause", "end", "unmount"] as const) {
  test(`an elevator request is cancelled on ${action} and its late answer is ignored`, async (t) => {
    let answer!: (stations: StationCheck[]) => void;
    const h = tripScreen(t, {
      itinerary,
      destination: { ...station("Musterstraße 1", END), id: "end", kind: "address" },
      startMs: clock("15:20:00"),
      settings: withElevatorMode(DEFAULT_SETTINGS, "required"),
      elevatorStatus: () => new Promise((resolve) => { answer = resolve; }),
    });
    await h.at(clock("15:29:00"));
    await h.fix(BETWEEN, 15, 12);
    assert.equal(h.liftChecks.length, 1);
    const signal = h.liftChecks[0].signal!;
    assert.equal(signal.aborted, false);
    if (action === "pause") await h.click("Pause trip");
    else if (action === "end") { await h.click("End"); await h.click("End now"); }
    else h.unmount();
    assert.equal(signal.aborted, true);
    answer([alight(true)]);
    await h.at(clock("15:39:00"));
    assert.equal(h.liftChecks.length, 1);
    assert.ok(h.outOnMap.every((out) => out.length === 0));
  });
}


test("elevator checks continue while the banner says to get off at the next stop", async (t) => {
  const train = { ...s3, stops: [{ ...station("S Ostkreuz", OSTKREUZ), departure: iso("15:37:00") }] };
  const h = tripScreen(t, {
    itinerary: { ...itinerary, legs: [itinerary.legs[0], train, itinerary.legs[2]] },
    destination: { ...station("Musterstraße 1", END), id: "end", kind: "address" },
    startMs: clock("15:20:00"),
    settings: withElevatorMode(DEFAULT_SETTINGS, "required"),
    elevatorStatus: () => Promise.resolve([alight(Date.now() >= clock("15:39:00"))]),
  });
  await h.at(clock("15:29:00"));
  await h.fix(BETWEEN, 15, 12);
  await h.at(clock("15:34:00"));
  assert.equal(h.liftChecks.length, 2);
  await h.at(clock("15:38:00"));
  await h.fix([13.49, 52.495], 15, 15);
  assert.match(h.text(), /Get off at the next stop/);
  await h.at(clock("15:39:00"));
  assert.equal(h.liftChecks.length, 3, "the five-minute cadence survives the banner change");
  assert.match(h.text(), /Elevator out of service/);
});


test("the map receives changed elevator details even when the station stays out of service", async (t) => {
  let status = "Wartungsarbeiten";
  const h = setup(t, "preferred", () => [{ ...alight(true), outOfService: [{ lat: 52.48117, lon: 13.525776, status }] }]);
  await h.at("15:29:00");
  await h.fix(BETWEEN, 15, 12);
  assert.equal(h.outOnMap.at(-1)?.[0].status, status);
  status = "Reparatur";
  await h.at("15:34:00");
  assert.equal(h.outOnMap.at(-1)?.[0].status, status);
});
