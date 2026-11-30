// DB FaSta, whether station elevators work now (v0.5.2): reading its answer, linking its elevators to
// ours, a platform whose every elevator is out of service taken as stairs only (and a leg sent to one
// that works), the modes with it, and the request side: no keys, the cache, the day's limit, failures.
// Made-up stations and FaSta answers (no real keys, no network); then public stations from our data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Itinerary, Leg, LegPlace, StationCheck } from "../lib/contract";
import { elevatorLines, elevatorOrder, elevatorsOut, newlyOut, rerouteOptions, stairsStations, stationLegs } from "../lib/elevator-mode";
import { fastaReport, matchCounts, matchFacilities, MATCH_M, parseFacilities, type ElevatorStates, type Facility } from "../lib/elevator-status";
import { elevatorFor, platformElevators, stationChecks, withElevators, type ElevatorData } from "../lib/elevators";
import { FASTA_BASE_URL, FASTA_DAILY_LIMIT, FASTA_TTL_MS, fastaSource } from "../lib/fasta";

const LAT = 52.5;
/** Metres east and north of a made-up point in our area. */
const at = (east: number, north: number, lon = 13.1): [number, number] => [lon + east / (111_320 * Math.cos((LAT * Math.PI) / 180)), LAT + north / 110_540];
const box = (lon: number): [number, number][][] => [
  [
    [lon - 0.0006, LAT - 0.00004],
    [lon + 0.0006, LAT - 0.00004],
    [lon + 0.0006, LAT + 0.00004],
    [lon - 0.0006, LAT + 0.00004],
    [lon - 0.0006, LAT - 0.00004],
  ],
];
// Musterhausen: an S-Bahn island platform with two elevators on it, one at each end, and one more
// from the street to the hall 60 m north (linked through the hall, as big stations are). Feldhalt:
// a regional halt with one elevator. Bergdorf: an S-Bahn platform with one elevator.
const W = at(-35, 0);
const E = at(35, 0);
const HALL = at(0, 60);
const FELD = at(0, 0, 13.2);
const BERG = at(0, 0, 13.3);
const data: ElevatorData = {
  elevators: [
    [W[0], W[1], "0;1", null, "yes", "Westseite", "Musterhausen"],
    [E[0], E[1], "0;1", null, "yes", "Ostseite", "Musterhausen"],
    [HALL[0], HALL[1], "0;1", null, "yes", "Hallenweg", "Musterhausen"],
    [FELD[0], FELD[1], "0;1", null, "yes", "Feldweg", "Feldhalt"],
    [BERG[0], BERG[1], "0;1", null, "yes", "Bergweg", "Bergdorf"],
  ],
  platforms: [
    ["S", "1;2", 1, box(13.1), [0, 1, 2], "E", [0, 1]],
    ["R", "", 1, box(13.2), [3], "E", [0, 1]],
    ["S", "", 1, box(13.3), [4], "E", [0, 1]],
  ],
};

/** A FaSta elevator as its answer has it. */
const raw = (equipmentnumber: number, [lon, lat]: [number, number], state: string, extra: Record<string, unknown> = {}) => ({
  equipmentnumber,
  type: "ELEVATOR",
  state,
  geocoordX: lon,
  geocoordY: lat,
  stationnumber: 1,
  description: "zu Gleis 1/2",
  ...(state === "ACTIVE" ? { stateExplanation: "available" } : state === "INACTIVE" ? { stateExplanation: "not available" } : {}),
  ...extra,
});
const facility = (equipment: number, p: [number, number], state: Facility["state"], status?: string): Facility => ({
  equipment,
  state,
  lon: p[0],
  lat: p[1],
  ...(status ? { status } : {}),
});
const states = (...list: Facility[]): ElevatorStates => matchFacilities(data, list);

test("FaSta's answer: elevators in our area only, malformed ones left out, DB's text kept when out of service", () => {
  const answer = [
    raw(1, at(-31, 2), "INACTIVE", { stateExplanation: "Wartungsarbeiten" }),
    raw(2, at(33, -1), "ACTIVE"),
    raw(3, at(0, 0, 13.2), "UNKNOWN"),
    // DB's usual text says nothing more than the state: left out, the map says "Out of service".
    raw(8, at(0, 0, 13.3), "INACTIVE"),
    { ...raw(4, at(0, 0), "ACTIVE"), type: "ESCALATOR" },
    raw(5, [11.58, 48.14], "INACTIVE"),
    raw(6, at(0, 0), "BROKEN"),
    { ...raw(7, at(0, 0), "ACTIVE"), geocoordX: "13.1" },
    null,
  ];
  assert.deepEqual(
    parseFacilities(answer).map((f) => [f.equipment, f.state, f.status ?? null]),
    [
      [1, "INACTIVE", "Wartungsarbeiten"],
      [2, "ACTIVE", null],
      [3, "UNKNOWN", null],
      [8, "INACTIVE", null],
    ],
  );
  assert.deepEqual(parseFacilities({ error: "nope" }), []);
});

test("matching: each FaSta elevator to our nearest within 30 m, one to one, closest pairs first", () => {
  // Two FaSta elevators near our west one: the closer takes it, the other is left (it may be the hall's).
  const matched = matchFacilities(data, [
    facility(10, at(-33, 4), "INACTIVE"),
    facility(11, at(-35, 1), "ACTIVE"),
    facility(12, at(35, 29), "ACTIVE"),
    facility(13, at(80, 0), "ACTIVE"),
  ]);
  assert.equal(matched.get(0)?.equipment, 11);
  assert.equal(matched.get(1)?.equipment, 12, "29 m away: still the same elevator");
  assert.equal(matched.size, 2, "45 m from anything: no match");
  assert.equal(MATCH_M, 30);
  assert.equal(matchFacilities(data, [facility(12, at(35, 29), "ACTIVE")], 20).size, 0, "tighter, it would miss");
  // By kind of train: two of Musterhausen's three S-Bahn elevators; nothing regional.
  assert.deepEqual(matchCounts(data, matched), { S: { elevators: 4, matched: 2 }, U: { elevators: 0, matched: 0 }, R: { elevators: 1, matched: 0 } });
});

// A route from Musterhausen (track 2) to Feldhalt by S-Bahn, and on to Bergdorf by regional train;
// bike legs to the first and from the last.
const stop = (name: string, [lon, lat]: [number, number], track?: string): LegPlace => ({ name, lat, lon, ...(track ? { track } : {}) });
const T = Date.parse("2026-12-07T09:00:00Z");
const iso = (min: number) => new Date(T + min * 60_000).toISOString();
const leg = (mode: Leg["mode"], from: LegPlace, to: LegPlace, start: number, end: number, transitMode?: string): Leg => ({
  mode,
  ...(transitMode ? { transitMode, lineName: transitMode === "SUBURBAN" ? "S1" : "RE1" } : {}),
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
const MUSTER = stop("Musterhausen", at(0, 0), "2");
const route: Itinerary = {
  startTime: iso(0),
  endTime: iso(40),
  durationSec: 2400,
  transfers: 1,
  legs: [
    leg("BIKE", stop("Büro", at(-400, 0)), MUSTER, 0, 6),
    leg("TRANSIT", MUSTER, stop("Feldhalt", FELD), 8, 20, "SUBURBAN"),
    leg("TRANSIT", stop("Feldhalt", FELD), stop("Bergdorf", BERG), 22, 32, "REGIONAL_RAIL"),
    leg("BIKE", stop("Bergdorf", BERG), stop("Musterstraße 1", at(300, 0, 13.3)), 32, 40),
  ],
};
const view = (checks: StationCheck[]) => checks.map((c) => [c.kind, c.station, c.access, c.outOfService?.length ?? 0]);

test("a platform whose every elevator on it is out of service is stairs only; one working, or unknown, keeps it", () => {
  // The platform's own: the two on it, not the hall's (linked to every platform through the hall).
  assert.deepEqual(platformElevators(data, 0), [0, 1]);
  const bothOut = states(facility(1, W, "INACTIVE", "Wartungsarbeiten"), facility(2, E, "INACTIVE"));
  assert.deepEqual(view(stationChecks(route, data, bothOut)), [
    ["board", "Musterhausen", "stairs", 2],
    ["transfer", "Feldhalt", "step-free", 0],
    ["alight", "Bergdorf", "elevator", 0],
  ]);
  assert.deepEqual(stationChecks(route, data, bothOut)[0].outOfService?.[0], { lat: W[1], lon: W[0], status: "Wartungsarbeiten" });
  // One of the two works; one isn't in FaSta; one is UNKNOWN: never stairs.
  for (const s of [
    states(facility(1, W, "INACTIVE"), facility(2, E, "ACTIVE")),
    states(facility(1, W, "INACTIVE")),
    states(facility(1, W, "INACTIVE"), facility(2, E, "UNKNOWN")),
  ]) {
    assert.equal(stationChecks(route, data, s)[0].access, "elevator");
  }
  // The getting-off end: out at Bergdorf.
  assert.deepEqual(view(stationChecks(route, data, states(facility(5, BERG, "INACTIVE"))))[2], ["alight", "Bergdorf", "stairs", 1]);
  // Without FaSta: exactly as v0.5.1.
  assert.deepEqual(stationChecks(route, data, undefined), stationChecks(route, data));
  assert.deepEqual(stationChecks(route, data, new Map()), stationChecks(route, data));
});

test("the bike leg goes to an elevator that works; with none working, to the nearest, said to be out", () => {
  const ride = route.legs[0];
  // Coming from the west: the west elevator, as without FaSta.
  assert.deepEqual(elevatorFor(data, MUSTER, "SUBURBAN", ride.geometry), elevatorFor(data, MUSTER, "SUBURBAN", ride.geometry, new Map()));
  assert.equal(elevatorFor(data, MUSTER, "SUBURBAN", ride.geometry)?.street, "Westseite");
  // The west one out of service: the east one instead, nothing said.
  const westOut = states(facility(1, W, "INACTIVE"), facility(2, E, "ACTIVE"));
  const east = elevatorFor(data, MUSTER, "SUBURBAN", ride.geometry, westOut);
  assert.equal(east?.street, "Ostseite");
  assert.equal(east?.outOfService, undefined);
  // Both out: the west one, out of service, with DB's text; the hall's (working) is not the platform's.
  const both = elevatorFor(data, MUSTER, "SUBURBAN", ride.geometry, states(facility(1, W, "INACTIVE", "Bauarbeiten"), facility(2, E, "INACTIVE")));
  assert.deepEqual([both?.street, both?.outOfService, both?.status], ["Westseite", true, "Bauarbeiten"]);
  assert.equal(withElevators(route, data, states(facility(2, E, "INACTIVE"))).legs[0].elevator?.street, "Westseite");
});

// Options for the modes, as a search brings them.
const option = (end: number, stations: StationCheck[]): Itinerary => ({ ...route, endTime: iso(end), stations });
const check = (access: StationCheck["access"], out = false): StationCheck => ({
  kind: "alight",
  station: "Bergdorf",
  lat: BERG[1],
  lon: BERG[0],
  access,
  ...(out ? { outOfService: [{ lat: BERG[1], lon: BERG[0], status: "Wartungsarbeiten" }] } : {}),
});

test("the modes: Required drops a route through an elevator out of service, Preferred moves it down, Doesn't matter ignores it", () => {
  const broken = option(30, [check("stairs", true)]);
  // 8 min slower: under the 10 min a route through stairs must save to stay up in Preferred.
  const fine = option(38, [check("elevator")]);
  assert.deepEqual(elevatorOrder([broken, fine], "required").allowed, [fine]);
  assert.deepEqual(elevatorOrder([broken, fine], "preferred"), { allowed: [fine], below: [broken] });
  assert.deepEqual(elevatorOrder([broken, fine], "any").allowed, [broken, fine]);
  // Required's fallback: when every route has one, the best stays, with its warning.
  assert.deepEqual(elevatorOrder([broken], "required").allowed, [broken]);
  assert.deepEqual(rerouteOptions([broken, fine], "required"), [fine]);
  // The reason says what it is.
  assert.deepEqual(elevatorLines(broken, "required"), [{ text: "⚠️ Elevator out of service at Bergdorf", level: "error", out: true }]);
  assert.deepEqual(elevatorLines(broken, "preferred"), [{ text: "⚠️ Elevator out of service at Bergdorf", level: "warn", out: true }]);
  assert.deepEqual(elevatorLines(broken, "any"), []);
  // The map: a crossed-out elevator chip, not a stairs chip; nothing in Doesn't matter.
  assert.deepEqual(stairsStations(broken, "preferred"), []);
  assert.deepEqual(elevatorsOut(broken, "preferred"), [{ lat: BERG[1], lon: BERG[0], status: "Wartungsarbeiten" }]);
  assert.deepEqual(elevatorsOut(broken, "any"), []);
});

test("during a trip: the stations ahead are sent as legs; only a newly broken get-off or change counts", () => {
  assert.deepEqual(
    stationLegs(route.legs, 1).map((l) => [l.mode, l.transitMode ?? null, l.from.name, l.to.name]),
    [
      ["TRANSIT", "SUBURBAN", "Musterhausen", "Feldhalt"],
      ["TRANSIT", "REGIONAL_RAIL", "Feldhalt", "Bergdorf"],
      ["BIKE", null, "Bergdorf", "Musterstraße 1"],
    ],
  );
  const now = [{ ...check("stairs", true), kind: "board" as const, station: "Musterhausen" }, check("stairs", true)];
  assert.deepEqual(newlyOut([check("elevator")], now), [now[1]], "the boarding station is where the rider is");
  assert.deepEqual(newlyOut([check("stairs", true)], now), [], "said at Start already");
  assert.deepEqual(newlyOut(undefined, [check("elevator")]), []);
});

/** A fetch answering from a list, counting requests and keeping what they sent. */
function fakeFetch(answers: (() => Response | Promise<Response>)[]) {
  const sent: { url: string; headers: Record<string, string> }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    sent.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const next = answers.shift();
    if (!next) throw new Error("no answer left");
    return next();
  }) as unknown as typeof fetch;
  return { fn, sent };
}
const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const KEYS = { clientId: "test-client", apiKey: "test-secret" };

test("no keys: no request at all, no status (as v0.5.1), nothing counted", async () => {
  const net = fakeFetch([ok([])]);
  for (const keys of [{}, { clientId: "x" }, { apiKey: "y" }, { clientId: "", apiKey: "" }]) {
    const source = fastaSource({ keys: () => keys, data, fetch: net.fn });
    assert.equal(await source.snapshot(), null);
    assert.deepEqual(source.info(), { keys: false, callsToday: 0 });
  }
  assert.equal(net.sent.length, 0);
});

test("with keys: one request for our area, the keys in headers only, kept 5 min; never logged", async () => {
  let now = T;
  const lines: string[] = [];
  const net = fakeFetch([ok([raw(1, W, "INACTIVE"), raw(2, E, "ACTIVE")]), ok([raw(1, W, "ACTIVE")])]);
  const source = fastaSource({ keys: () => KEYS, data, fetch: net.fn, now: () => now, userAgent: "bike-project/test", log: (l) => lines.push(l) });
  const [a, b] = await Promise.all([source.snapshot(), source.snapshot()]);
  assert.equal(a, b, "two at once share one request");
  assert.equal(net.sent.length, 1);
  assert.equal(net.sent[0].url, `${FASTA_BASE_URL}/facilities?type=ELEVATOR&area=12.95%2C52.3%2C13.85%2C52.72`);
  assert.deepEqual([net.sent[0].headers["DB-Client-Id"], net.sent[0].headers["DB-Api-Key"], net.sent[0].headers["User-Agent"]], ["test-client", "test-secret", "bike-project/test"]);
  assert.equal(a?.states.get(0)?.state, "INACTIVE");
  now += FASTA_TTL_MS - 1;
  assert.equal(await source.snapshot(), a);
  now += 1;
  assert.equal((await source.snapshot())?.states.get(0)?.state, "ACTIVE");
  assert.equal(net.sent.length, 2);
  assert.ok(lines.every((l) => !l.includes("test-secret") && !l.includes("test-client")));
  assert.deepEqual(source.info(), { keys: true, callsToday: 2 });
});

test("the day's limit: 400 requests, then no status until the next day (UTC)", async () => {
  assert.equal(FASTA_DAILY_LIMIT, 400);
  let now = Date.parse("2026-12-07T00:00:00Z");
  const net = fakeFetch(Array.from({ length: 5 }, () => ok([])));
  const source = fastaSource({ keys: () => KEYS, data, fetch: net.fn, now: () => now, limit: 3 });
  for (let i = 0; i < 3; i++) {
    assert.ok(await source.snapshot());
    now += FASTA_TTL_MS;
  }
  assert.equal(await source.snapshot(), null);
  assert.equal(net.sent.length, 3, "the fourth is never asked");
  now = Date.parse("2026-12-08T00:00:00Z");
  assert.ok(await source.snapshot());
  assert.equal(net.sent.length, 4);
});

test("FaSta failing or slow: no status, no error, and no new try for a minute", async () => {
  let now = T;
  const net = fakeFetch([
    () => new Response("{}", { status: 500 }),
    () => Promise.reject(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })),
    ok("not a list"),
  ]);
  const source = fastaSource({ keys: () => KEYS, data, fetch: net.fn, now: () => now });
  assert.equal(await source.snapshot(), null);
  // The status check says why, never the keys.
  assert.deepEqual(source.info().lastError, { reason: "status 500", at: new Date(T).toISOString() });
  now += 30_000;
  assert.equal(await source.snapshot(), null);
  assert.equal(net.sent.length, 1, "within the minute, nothing asked");
  now += 30_000;
  assert.equal(await source.snapshot(), null);
  assert.equal(source.info().lastError?.reason, "TimeoutError");
  now += 60_000;
  const answer = await source.snapshot();
  assert.equal(answer?.facilities.length, 0, "an answer that isn't a list: no elevators, so nothing out");
  assert.equal(net.sent.length, 3);
});

test("the area filter refused: asked once more for all of Germany, filtered here, from then on", async () => {
  let now = T;
  const net = fakeFetch([() => new Response("{}", { status: 400 }), ok([raw(1, W, "INACTIVE"), raw(9, [11.58, 48.14], "INACTIVE")]), ok([])]);
  const source = fastaSource({ keys: () => KEYS, data, fetch: net.fn, now: () => now });
  const snapshot = await source.snapshot();
  assert.deepEqual([snapshot?.byArea, snapshot?.facilities.length], [false, 1]);
  assert.equal(net.sent[1].url, `${FASTA_BASE_URL}/facilities?type=ELEVATOR`);
  now += FASTA_TTL_MS;
  await source.snapshot();
  assert.equal(net.sent[2].url, `${FASTA_BASE_URL}/facilities?type=ELEVATOR`);
});

// Public stations, from our OpenStreetMap data: a FaSta elevator a few metres off each of ours.
const osm = JSON.parse(readFileSync(new URL("../lib/server/data/elevators.json", import.meta.url), "utf8")) as ElevatorData;

test("public stations: at Ostkreuz, Südkreuz and Gesundbrunnen a platform hangs on the elevators on it, not every one in the station", () => {
  const named = (name: string) => osm.platforms.map((p, i) => ({ p, i })).filter(({ p }) => p[4].some((e) => osm.elevators[e][6]?.includes(name)));
  for (const name of ["Ostkreuz", "Südkreuz", "Gesundbrunnen"]) {
    for (const { p, i } of named(name)) {
      const own = platformElevators(osm, i);
      assert.ok(own.length >= 1 && own.every((e) => p[4].includes(e)), `${name} ${p[1]}`);
    }
    // The lower platforms, each on its own one or two; never all the station's.
    assert.ok(named(name).some(({ p, i }) => platformElevators(osm, i).length < p[4].length), name);
  }
  // FaSta a few metres off each of ours at Ostkreuz, all working, but the two on platform 3/4 out of service.
  const ostkreuz = osm.elevators.map((row, e) => ({ row, e })).filter(({ row }) => row[6]?.includes("Ostkreuz"));
  const platform34 = named("Ostkreuz").find(({ p }) => p[0] === "S" && p[1] === "3;4")!.i;
  const own = new Set(platformElevators(osm, platform34));
  const fasta = ostkreuz.map(({ row, e }, k) => facility(100 + k, [row[0] + 0.00004, row[1] + 0.00003], own.has(e) ? "INACTIVE" : "ACTIVE"));
  const matched = matchFacilities(osm, fasta);
  assert.equal(matched.size, ostkreuz.length);
  const ostkreuzStop = stop("S Ostkreuz", [osm.elevators[[...own][0]][0], osm.elevators[[...own][0]][1]], "3");
  const ride = leg("TRANSIT", ostkreuzStop, stop("S Karlshorst", [13.525853, 52.481111]), 0, 8, "SUBURBAN");
  const checks = stationChecks({ ...route, legs: [ride] }, osm, matched);
  assert.deepEqual([checks[0].access, checks[0].outOfService?.length], ["stairs", own.size]);
  // The report: every Ostkreuz elevator matched, all within a few metres.
  const report = fastaReport(osm, fasta, matched);
  assert.equal(report.stations.Ostkreuz.matched, ostkreuz.length);
  assert.ok(report.stations.Ostkreuz.metres.every((m) => m !== null && m < 10));
  assert.equal(report.outOfService.length, own.size);
});


test("FaSta diagnostics never echo arbitrary exception messages or names", async () => {
  for (const failure of [new Error(`status ${KEYS.apiKey}`), Object.assign(new Error("request failed"), { name: KEYS.clientId })]) {
    const lines: string[] = [];
    const net = fakeFetch([() => Promise.reject(failure)]);
    const source = fastaSource({ keys: () => KEYS, data, fetch: net.fn, log: (line) => lines.push(line) });
    assert.equal(await source.snapshot(), null);
    assert.equal(source.info().lastError?.reason, "failed");
    const diagnostics = JSON.stringify([source.info(), lines]);
    assert.ok(!diagnostics.includes(KEYS.apiKey) && !diagnostics.includes(KEYS.clientId));
  }
});


test("matching ties are independent of response order and repeated equipment is never matched twice", () => {
  const coincident: ElevatorData = { ...data, elevators: [data.elevators[0], data.elevators[0]] };
  const a = facility(10, W, "ACTIVE");
  const b = facility(20, W, "INACTIVE");
  assert.deepEqual(matchFacilities(coincident, [a, b]), matchFacilities(coincident, [b, a]));
  assert.equal(matchFacilities(coincident, [b, a]).get(0)?.equipment, 10);
  assert.equal(matchFacilities(coincident, [a, { ...a }]).size, 1);
  assert.equal(matchFacilities(coincident, [a, { ...a, state: "INACTIVE" }]).size, 0, "conflicting copies cannot establish an outage");
  assert.deepEqual(parseFacilities([raw(NaN, W, "INACTIVE"), raw(Infinity, W, "INACTIVE")]), []);
});


test("a linked transfer cannot override a platform outage; the same platform still needs no elevator", () => {
  const upper = at(0, 0);
  const lower = at(0, 20);
  const linked: ElevatorData = {
    elevators: [[...upper, "0;1", null, "yes", null, "Musterhausen"]],
    platforms: [
      ["S", "1", 1, [ [at(-60, 0), at(60, 0)] ], [0], "E", [0, 1]],
      ["S", "2", 0, [ [at(-60, 20), at(60, 20)] ], [], "F", [0]],
    ],
  };
  const incoming = leg("TRANSIT", stop("Bergdorf", BERG), stop("Musterhausen", upper, "1"), 0, 10, "SUBURBAN");
  const outgoing = leg("TRANSIT", stop("Musterhausen", lower, "2"), stop("Bergdorf", BERG), 12, 22, "SUBURBAN");
  const itinerary = { ...route, legs: [incoming, outgoing] };
  const out: ElevatorStates = new Map([[0, { state: "INACTIVE", equipment: 1, distanceM: 0 }]]);
  assert.equal(stationChecks(itinerary, linked)[1].access, "elevator");
  const transfer = stationChecks(itinerary, linked, out)[1];
  assert.equal(transfer.access, "stairs");
  assert.equal(transfer.outOfService?.length, 1);
  for (const state of ["UNKNOWN", "ACTIVE"] as const) {
    assert.equal(stationChecks(itinerary, linked, new Map([[0, { state, equipment: 1, distanceM: 0 }]]))[1].access, "elevator");
  }
  assert.equal(stationChecks({ ...itinerary, legs: [incoming, { ...outgoing, from: incoming.to }] }, linked, out)[1].access, "step-free");
});

test("concurrent failures share one request and the same one-minute back-off", async () => {
  let now = T;
  let fail!: (reason: Error) => void;
  let calls = 0;
  const source = fastaSource({
    keys: () => KEYS, data, now: () => now,
    fetch: (() => { calls++; return new Promise<Response>((_resolve, reject) => { fail = reject; }); }) as typeof fetch,
  });
  const batch = Array.from({ length: 20 }, () => source.snapshot());
  assert.equal(calls, 1);
  fail(new TypeError("offline"));
  assert.ok((await Promise.all(batch)).every((result) => result === null));
  now += 59_999;
  assert.ok((await Promise.all(Array.from({ length: 20 }, () => source.snapshot()))).every((result) => result === null));
  assert.equal(calls, 1);
  now++;
  const retry = source.snapshot();
  assert.equal(calls, 2);
  fail(new TypeError("offline"));
  assert.equal(await retry, null);
});

test("concurrent area fallback consumes the same daily budget, reset at UTC midnight", async () => {
  let now = Date.parse("2026-12-07T22:59:59Z");
  const net = fakeFetch([() => new Response(null, { status: 400 }), ok([])]);
  const source = fastaSource({ keys: () => KEYS, data, fetch: net.fn, now: () => now, limit: 1 });
  assert.ok((await Promise.all(Array.from({ length: 20 }, () => source.snapshot()))).every((result) => result === null));
  assert.equal(net.sent.length, 1, "area fallback cannot exceed the remaining quota");
  now = Date.parse("2026-12-07T23:00:00Z");
  assert.equal(await source.snapshot(), null, "Berlin midnight does not reset a UTC quota");
  now = Date.parse("2026-12-08T00:00:00Z");
  const answers = await Promise.all(Array.from({ length: 20 }, () => source.snapshot()));
  assert.ok(answers[0]);
  assert.ok(answers.every((result) => result === answers[0]));
  assert.equal(net.sent.length, 2);
  assert.equal(net.sent[1].url, `${FASTA_BASE_URL}/facilities?type=ELEVATOR`);
});
