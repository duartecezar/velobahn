// The elevator modes (docs/decisions.md P6, T3; v0.5.0): the setting and its default by bike, how a
// bike gets to each platform of a route, and which routes Required and Preferred offer. Made-up
// stations and routes, then a few public stations against our OpenStreetMap data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Itinerary, Leg, LegPlace, StationCheck } from "../lib/contract";
import { stationChecks, type ElevatorData } from "../lib/elevators";
import { elevatorLines, elevatorOrder, rankInMode, rerouteOptions, stairsStations } from "../lib/elevator-mode";
import { rerouteOption } from "../lib/profiles";
import { DEFAULT_SETTINGS, parseSettings, withBike, withElevatorMode } from "../lib/settings";

test("setting: an e-bike requires elevators, a normal bike doesn't check; chosen by hand, it stays", () => {
  assert.equal(DEFAULT_SETTINGS.elevators, "any");
  assert.equal(withBike(DEFAULT_SETTINGS, "ebike").elevators, "required");
  assert.equal(withBike(withBike(DEFAULT_SETTINGS, "ebike"), "normal").elevators, "any");
  // By hand: the bike no longer changes it.
  const mine = withElevatorMode(withBike(DEFAULT_SETTINGS, "ebike"), "preferred");
  assert.equal(withBike(mine, "normal").elevators, "preferred");
  assert.equal(withBike(withElevatorMode(DEFAULT_SETTINGS, "any"), "ebike").elevators, "any");
  // Stored: settings from before v0.5 follow the bike; one chosen by hand is read back as such.
  assert.equal(parseSettings({ bike: "ebike", speedKmh: 17, avoid: [], ticket: "none" }).elevators, "required");
  assert.equal(parseSettings({ bike: "ebike", elevators: "preferred" }).elevators, "required", "not by hand: the bike's");
  assert.deepEqual(
    [parseSettings({ bike: "ebike", elevators: "any", elevatorsByHand: true })].map((s) => [s.elevators, s.elevatorsByHand]),
    [["any", true]],
  );
  assert.equal(parseSettings({ bike: "normal", elevators: "stairs", elevatorsByHand: true }).elevators, "any");
});

// Made-up stations along one street: platforms as small boxes.
const LAT = 52.5;
const box = (lon: number, dLat = 0): [number, number][][] => [
  [
    [lon - 0.0006, LAT + dLat - 0.00004],
    [lon + 0.0006, LAT + dLat - 0.00004],
    [lon + 0.0006, LAT + dLat + 0.00004],
    [lon - 0.0006, LAT + dLat + 0.00004],
    [lon - 0.0006, LAT + dLat - 0.00004],
  ],
];
const data: ElevatorData = {
  elevators: [[13.1, LAT + 0.0001, "0;1", null, "yes", "Musterstraße", "Musterhausen"]],
  platforms: [
    // 0: an S-Bahn island platform, tracks 1 and 2, by elevator.
    ["S", "1;2", 1, box(13.1), [0], "E", [0, 1]],
    // 1: an S-Bahn platform with stairs only, tracks 3 and 4, beside it.
    ["S", "3;4", 1, box(13.1, 0.0004), [], "N", [1]],
    // 2: a U-Bahn platform below, reached by an elevator from platform 0's mezzanine.
    ["U", "", -1, box(13.1, -0.0004), [], "N", [-1, 1]],
    // 3: a halt at street level.
    ["R", "", 0, box(13.2), [], "F", [0]],
    // 4: a platform we know nothing about.
    ["S", "", null, box(13.3), [], "?", []],
    // 5: stairs only, another station.
    ["U", "", -2, box(13.4), [], "N", [-2]],
  ],
};
const T = Date.parse("2026-12-07T09:00:00Z");
const iso = (min: number) => new Date(T + min * 60_000).toISOString();
const stop = (name: string, lon: number, dLat = 0, track?: string): LegPlace => ({ name, lat: LAT + dLat, lon, ...(track ? { track } : {}) });
const train = (from: LegPlace, to: LegPlace, mode: string, start: number, end: number, line = "S1"): Leg => ({
  mode: "TRANSIT",
  transitMode: mode,
  lineName: line,
  from,
  to,
  startTime: iso(start),
  endTime: iso(end),
  durationSec: (end - start) * 60,
  geometry: [
    [from.lon, from.lat],
    [to.lon, to.lat],
  ],
  realTime: false,
});
const walk = (from: LegPlace, to: LegPlace, start: number, end: number): Leg => ({ ...train(from, to, "WALK", start, end), mode: "WALK" });
const route = (legs: Leg[], transfers = 0): Itinerary => ({
  startTime: legs[0].startTime,
  endTime: legs.at(-1)!.endTime,
  durationSec: (Date.parse(legs.at(-1)!.endTime) - Date.parse(legs[0].startTime)) / 1000,
  transfers,
  legs,
});
const access = (checks: StationCheck[]) => checks.map((c) => [c.kind, c.station, c.platform ?? null, c.access]);

test("platforms: by elevator, step-free at street level, stairs only, unknown; trams not counted", () => {
  const it = route([train(stop("Musterhausen", 13.1, 0, "2"), stop("Feldhalt", 13.2), "SUBURBAN", 0, 5), train(stop("Feldhalt", 13.2), stop("Nirgendwo", 13.3), "REGIONAL_RAIL", 8, 12)]);
  assert.deepEqual(access(stationChecks(it, data)), [
    ["board", "Musterhausen", "2", "elevator"],
    ["transfer", "Feldhalt", null, "step-free"],
    ["alight", "Nirgendwo", null, "unknown"],
  ]);
  const tram = route([train(stop("Musterhausen", 13.1), stop("Feldhalt", 13.2), "TRAM", 0, 5, "M4")]);
  assert.deepEqual(stationChecks(tram, data), []);
});

test("a change of trains: across the same platform nothing; an elevator linking the platforms counts; else the worse", () => {
  const across = route([train(stop("Musterhausen", 13.0), stop("Musterhausen", 13.1, 0, "1"), "SUBURBAN", 0, 5), train(stop("Musterhausen", 13.1, 0, "2"), stop("Feldhalt", 13.2), "SUBURBAN", 7, 12, "S2")], 1);
  assert.deepEqual(access(stationChecks(across, data)).slice(1, 2), [["transfer", "Musterhausen", "2", "step-free"]]);
  // From the S-Bahn's island platform down to the U-Bahn: linked by the mezzanine's elevator.
  const down = route([train(stop("A", 13.0), stop("Musterhausen", 13.1, 0, "1"), "SUBURBAN", 0, 5), walk(stop("Musterhausen", 13.1), stop("Musterhausen", 13.1, -0.0004), 5, 7), train(stop("Musterhausen U", 13.1, -0.0004), stop("Feldhalt", 13.2), "SUBWAY", 8, 12, "U9")], 1);
  assert.deepEqual(access(stationChecks(down, data))[1], ["transfer", "Musterhausen U", null, "elevator"]);
  // From the stairs-only platform 3/4: stairs, whatever the other.
  const stairs = route([train(stop("A", 13.0), stop("Musterhausen", 13.1, 0.0004, "3"), "SUBURBAN", 0, 5), train(stop("Musterhausen", 13.1, 0, "1"), stop("Feldhalt", 13.2), "SUBURBAN", 7, 12, "S2")], 1);
  assert.deepEqual(access(stationChecks(stairs, data))[1], ["transfer", "Musterhausen", "3", "stairs"]);
});

// Options for the modes: what their stations say is all that matters here.
const option = (end: number, transfers: number, stations: StationCheck["access"][] = [], start = 0): Itinerary => ({
  ...route([train(stop("A", 13.0), stop("B", 13.05), "SUBURBAN", start, end)], transfers),
  stations: stations.map((a, i) => ({ kind: "board", station: `Station ${i + 1}`, platform: "2", lat: LAT, lon: 13 + i / 100, access: a })),
});

test("Required: a route through stairs goes; unknown never; if every route would go, the best stays with its warning", () => {
  const clean = option(40, 0, ["elevator"]);
  const stairsFast = option(25, 0, ["elevator", "stairs"]);
  const unknown = option(30, 0, ["unknown"]);
  assert.deepEqual(elevatorOrder([stairsFast, unknown, clean], "required").allowed, [unknown, clean]);
  const only = [option(30, 0, ["stairs"]), option(22, 0, ["stairs"])];
  assert.deepEqual(elevatorOrder(only, "required").allowed, [only[1]]);
  assert.deepEqual(elevatorLines(only[1], "required"), [{ text: "⚠️ No elevator at Station 1 (Platform 2)", level: "error" }]);
  assert.deepEqual(elevatorLines(unknown, "required"), [{ text: "Elevator unknown at Station 1 (Platform 2)", level: "note" }]);
  assert.deepEqual(elevatorLines(only[1], "any"), []);
});

test("Preferred: a route through stairs moves down, unless at least 10 min faster than the best without", () => {
  const clean = option(40, 0, ["elevator"]);
  const slightly = option(32, 0, ["stairs"]);
  const much = option(29, 0, ["stairs"]);
  const order = elevatorOrder([much, slightly, clean], "preferred");
  assert.deepEqual(order.allowed, [much, clean]);
  assert.deepEqual(order.below, [slightly]);
  assert.deepEqual(elevatorLines(much, "preferred"), [{ text: "⚠️ Stairs at Station 1 (Platform 2)", level: "warn" }]);
  // Doesn't matter: nothing moves.
  assert.deepEqual(elevatorOrder([much, slightly, clean], "any").allowed, [much, slightly, clean]);
});

test("needless transfers: one more must arrive at least 5 min earlier, in Required and Preferred", () => {
  const direct = option(40, 0, ["elevator"]);
  const oneMore = option(37, 1, ["elevator", "elevator"]);
  const worthIt = option(34, 1, ["elevator", "elevator"]);
  assert.deepEqual(elevatorOrder([oneMore, direct], "required").below, [oneMore]);
  assert.deepEqual(elevatorOrder([worthIt, direct], "preferred").allowed, [worthIt, direct]);
  assert.deepEqual(elevatorOrder([oneMore, direct], "any").allowed, [oneMore, direct]);
});

test("the list: Fastest is the fastest allowed, what moved down comes last; reroutes obey the mode", () => {
  const clean = option(40, 0, ["elevator"]);
  const stairs = option(32, 0, ["stairs"]);
  const listed = rankInMode({ itineraries: [stairs, clean] }, false, "preferred");
  assert.equal(listed[0].endTime, clean.endTime);
  assert.deepEqual(listed[0].profiles?.[0], "fastest");
  assert.equal(listed.at(-1)!.endTime, stairs.endTime);
  assert.deepEqual(
    rankInMode({ itineraries: [stairs, clean] }, false, "required").map((it) => it.endTime),
    [clean.endTime],
  );
  // A new route during a trip: never through stairs in Required while another is there.
  assert.equal(rerouteOption(rerouteOptions([stairs, clean], "required")), clean);
  assert.equal(rerouteOption(rerouteOptions([stairs, clean], "any")), stairs);
  assert.equal(rerouteOption(rerouteOptions([stairs], "required")), stairs, "the best there is, rather than nothing");
  assert.deepEqual(stairsStations(stairs, "required").length, 1);
  assert.deepEqual(stairsStations(stairs, "any"), []);
});

// Our OpenStreetMap data (scripts/build-elevators.mjs), at public stations.
const osm = JSON.parse(readFileSync(new URL("../lib/server/data/elevators.json", import.meta.url), "utf8")) as ElevatorData;
const at = (name: string, lon: number, lat: number, track?: string): LegPlace => ({ name, lon, lat, ...(track ? { track } : {}) });

test("real data: S+U Alexanderplatz by elevator, S-Bahn to U8 linked; U Afrikanische Straße and U Paulsternstraße stairs only; a tram stop not counted", () => {
  const alexS = at("S+U Alexanderplatz", 13.411151, 52.521634, "3");
  const alexU8 = at("S+U Alexanderplatz", 13.413647, 52.521553);
  const s3 = route([train(at("S Hackescher Markt", 13.402359, 52.522605), alexS, "SUBURBAN", 0, 2, "S3"), walk(alexS, alexU8, 2, 6), train(alexU8, at("U Weinmeisterstraße", 13.405, 52.5253), "SUBWAY", 7, 9, "U8")], 1);
  const checks = stationChecks(s3, osm);
  assert.deepEqual(
    checks.filter((c) => c.station.includes("Alexanderplatz")).map((c) => [c.kind, c.access]),
    [["transfer", "elevator"]],
  );
  const u6 = route([train(at("U Afrikanische Straße", 13.334549, 52.560282), at("U Rehberge", 13.3407, 52.5568), "SUBWAY", 0, 2, "U6")]);
  assert.equal(stationChecks(u6, osm)[0].access, "stairs");
  const u7 = route([train(at("U Paulsternstraße", 13.247471, 52.538012), at("U Rohrdamm", 13.2625, 52.5374), "SUBWAY", 0, 2, "U7")]);
  assert.equal(stationChecks(u7, osm)[0].access, "stairs");
  const m4 = route([train(at("S+U Alexanderplatz/Dircksenstr.", 13.4112, 52.5228), at("Spandauer Str./Marienkirche", 13.4048, 52.5199), "TRAM", 0, 3, "M4")]);
  assert.deepEqual(stationChecks(m4, osm), []);
});

test("short-hop filtering precedes transfer demotion in both planner and reroutes", () => {
  const hop = option(40, 0, ["unknown"]);
  hop.legs[0].distanceM = 1500;
  const solid = option(37, 1, ["elevator"]);
  for (const mode of ["required", "preferred"] as const) {
    const listed = rankInMode({ itineraries: [hop, solid] }, false, mode);
    assert.deepEqual(listed.map((it) => it.endTime), [solid.endTime]);
    assert.deepEqual(listed[0].profiles?.[0], "fastest");
    assert.equal(rerouteOption(rerouteOptions([hop, solid], mode)), solid);
  }
});

test("demoted stairs options cannot reintroduce a short hop suppressed by an allowed route", () => {
  const hop = option(37, 0, ["stairs"]);
  hop.legs[0].distanceM = 1500;
  const solid = option(40, 0, ["elevator"]);
  const listed = rankInMode({ itineraries: [hop, solid] }, false, "preferred");
  assert.deepEqual(listed.map((it) => it.endTime), [solid.endTime]);
});

test("transfer thresholds preserve the Fastest tie-break and work for arrive-by searches", () => {
  const direct = option(40, 0, ["unknown"]);
  const tie = option(38, 1, ["elevator"]);
  const enough = option(35, 1, ["elevator"]);
  assert.equal(rankInMode({ itineraries: [tie, direct] }, false, "required")[0].transfers, 0);
  assert.equal(rankInMode({ itineraries: [enough, direct] }, false, "required")[0].transfers, 1);
  const later = option(40, 1, ["elevator"], 5);
  assert.equal(rankInMode({ itineraries: [direct, later] }, true, "preferred")[0].startTime, later.startTime);
});

test("Required fallback trains cannot restore stairs when the direct ride is accessible", () => {
  const ride = option(40, 0);
  ride.legs[0].mode = "BIKE";
  const stairs = option(30, 0, ["stairs"]);
  const unknown = option(42, 0, ["unknown"]);
  assert.deepEqual(
    rankInMode({ itineraries: [ride], bikesUnknown: [stairs] }, false, "required").map((it) => it.endTime),
    [ride.endTime],
  );
  const listed = rankInMode({ itineraries: [ride], bikesUnknown: [stairs, unknown] }, false, "required");
  // The ride all the way is Fastest: first, as every Fastest is (owner, 2026-12-29).
  assert.deepEqual(listed.map((it) => it.endTime), [ride.endTime, unknown.endTime]);
  assert.equal(listed[1].bikesUnknown, true);
  assert.equal(listed[1].profiles, undefined);
});

test("Preferred fallback trains with stairs move down without disappearing or exceeding the cap", () => {
  const ride = option(40, 0);
  ride.legs[0].mode = "BIKE";
  const stairs = option(34, 0, ["stairs"]);
  const clean = option(42, 0, ["elevator"]);
  const later = option(45, 0, ["unknown"]);
  const last = option(47, 0, ["unknown"]);
  const listed = rankInMode({ itineraries: [ride], bikesUnknown: [stairs, clean] }, false, "preferred");
  // The ride all the way is Fastest, so first (owner, 2026-12-29); the train with stairs moved down, under Other options.
  assert.deepEqual(listed.map((it) => it.endTime), [ride.endTime, clean.endTime, stairs.endTime]);
  assert.ok(listed.slice(1).every((it) => it.bikesUnknown && !it.profiles));
  assert.equal(listed[2].later, true);
  const capped = rankInMode({ itineraries: [ride], bikesUnknown: [stairs, clean, later, last] }, false, "preferred");
  assert.deepEqual(capped.map((it) => it.endTime), [ride.endTime, clean.endTime, later.endTime, last.endTime]);
});
