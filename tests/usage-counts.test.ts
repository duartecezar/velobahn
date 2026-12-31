// The daily usage counts (v0.8.0, docs/decisions.md P11): names only, from fixed lists or a
// station's name; the server adds one to each, with no IP and no coordinate. Public stations.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import { DEFAULT_SETTINGS, parseSettings, syncedSettings, usageCountsOn, withUsageCounts } from "../lib/settings";
import {
  COUNTS_PER_IP,
  isStationName,
  MAX_NAMES_PER_DAY,
  planNames,
  routeStations,
  startCounts,
  startNames,
  USAGE_SWITCH_LABEL,
  USAGE_TEXTS,
} from "../lib/usage-counts";

const { countRoutes } = await import("../lib/server/usage");

const place = (name: string, lat = 52.5, lon = 13.3) => ({ name, lat, lon });
const leg = (mode: Leg["mode"], from: string, to: string, transitMode?: string): Leg => ({
  mode, from: place(from), to: place(to), startTime: "2027-01-12T07:00:00Z", endTime: "2027-01-12T07:10:00Z", durationSec: 600, realTime: true, geometry: [],
  ...(transitMode ? { transitMode, lineName: "X" } : {}),
});
const route = (legs: Leg[], profiles?: Itinerary["profiles"]): Itinerary => ({ startTime: "2027-01-12T07:00:00Z", endTime: "2027-01-12T07:40:00Z", durationSec: 2400, transfers: 1, legs, ...(profiles ? { profiles } : {}) });

test("a station's name: letters and the marks station names use; never a coordinate or an address with a house number", () => {
  for (const ok of ["S Westend", "S+U Gesundbrunnen", "U Kottbusser Tor", "Berlin Hbf (tief)", "S+U Zoologischer Garten Bhf (Berlin)", "Flughafen BER - Terminal 1-2"]) assert.ok(isStationName(ok), ok);
  for (const bad of ["", "52.52080", "13,28476 S Westend", "Musterweg 12", "Beispielstr. 3a", "123", "x".repeat(61), "S Westend\n", "<b>S Westend</b>", "a@b.de", 7]) assert.equal(isStationName(bad), false, String(bad));
});

test("a started route's stations: where each train is boarded and left, once each, at most six; buses and bike legs left out", () => {
  const it = route([
    leg("BIKE", "Spandauer Damm", "S Westend"),
    leg("TRANSIT", "S Westend", "S+U Gesundbrunnen", "SUBURBAN"),
    leg("TRANSIT", "S+U Gesundbrunnen", "U Voltastr.", "SUBWAY"),
    leg("TRANSIT", "U Voltastr.", "Bus stop 1", "BUS"),
    leg("BIKE", "Bus stop 1", "Mauerpark"),
  ], ["least"]);
  assert.deepEqual(routeStations(it), ["S Westend", "S+U Gesundbrunnen", "U Voltastr."]);
  const many = route(["A", "B", "C", "D", "E", "F", "G", "H"].map((x, i) => leg("TRANSIT", `S ${x}`, `S ${x}${i}x`, "SUBURBAN")));
  assert.equal(routeStations(many).length, 6);
  assert.deepEqual(startCounts(it, { ...DEFAULT_SETTINGS, bike: "ebike", elevators: "required" }), {
    profile: "least",
    bike: "ebike",
    elevators: "required",
    stations: ["S Westend", "S+U Gesundbrunnen", "U Voltastr."],
  });
  assert.equal(startCounts(route([]), DEFAULT_SETTINGS).profile, "other", "a route that is no profile");
});

test("the names a Start adds one to; anything not from the lists, or not a station's name, is refused whole", () => {
  assert.deepEqual(startNames({ profile: "fastest", bike: "normal", elevators: "any", stations: ["S Westend", "S Westend", "S+U Gesundbrunnen"] }), [
    "start", "profile:fastest", "bike:normal", "elevators:any", "station:S Westend", "station:S+U Gesundbrunnen",
  ]);
  const good = { profile: "fastest", bike: "normal", elevators: "any", stations: [] };
  assert.ok(startNames(good));
  for (const bad of [
    { ...good, profile: "slowest" },
    { ...good, bike: "cargo" },
    { ...good, elevators: "sometimes" },
    { ...good, stations: ["Musterweg 12"] },
    { ...good, stations: ["52.52080, 13.28490"] },
    { ...good, stations: Array(7).fill("S Westend") },
    { ...good, stations: "S Westend" },
    null,
    [good],
  ]) assert.equal(startNames(bad), null, JSON.stringify(bad));
});

test("a route search's names: found, nothing found, or failed and how", () => {
  assert.deepEqual(planNames({ kind: "found" }), ["search"]);
  assert.deepEqual(planNames({ kind: "none" }), ["search", "plan_no_result"]);
  assert.deepEqual(planNames({ kind: "error", code: "upstream_timeout" }), ["search", "plan_error:upstream_timeout"]);
  assert.deepEqual(planNames({ kind: "error", code: "Weird Code!" }), ["search", "plan_error:other"]);
});

function server(now = () => Date.parse("2027-01-12T10:00:00Z")) {
  const added: { names: string[]; limit: number }[] = [];
  const routes = countRoutes({ add: async (names, limit) => void added.push({ names, limit }), now });
  const post = (body: unknown, ip = "203.0.113.7") =>
    routes.POST(new Request("https://velobahn.app/api/count", { method: "POST", headers: { "x-forwarded-for": ip }, body: JSON.stringify(body) }));
  return { post, added };
}
const START = { profile: "fastest", bike: "normal", elevators: "any", stations: ["S Westend"] };

test("POST /api/count: the names, with the day's limit of names; no IP or coordinate reaches the table", async () => {
  const s = server();
  const res = await s.post({ ...START, lat: 52.52, lon: 13.28, ip: "1.2.3.4" }, "198.51.100.23");
  assert.equal(res.status, 204);
  assert.deepEqual(s.added, [{ names: ["start", "profile:fastest", "bike:normal", "elevators:any", "station:S Westend"], limit: MAX_NAMES_PER_DAY }]);
  assert.equal(MAX_NAMES_PER_DAY, 300);
  assert.doesNotMatch(JSON.stringify(s.added), /198\.51|1\.2\.3\.4|52\.52|13\.28/);
});

test("POST /api/count: twenty per IP a day in memory; a bad body is 400 and adds nothing", async () => {
  assert.equal(COUNTS_PER_IP, 20);
  const s = server();
  for (let i = 0; i < 20; i++) assert.equal((await s.post(START)).status, 204);
  assert.equal((await s.post(START)).status, 429);
  assert.equal((await s.post(START, "203.0.113.8")).status, 204);
  const t = server();
  assert.equal((await t.post({ ...START, stations: ["Musterweg 12"] })).status, 400);
  assert.equal(t.added.length, 0);
});

test("the switch: off unless switched on, kept as true only, and it syncs with the other settings", () => {
  assert.equal(usageCountsOn(DEFAULT_SETTINGS), false);
  assert.equal(usageCountsOn(parseSettings({})), false);
  assert.equal(usageCountsOn(parseSettings({ usageCounts: "yes" })), false);
  const on = withUsageCounts(DEFAULT_SETTINGS, true);
  assert.equal(usageCountsOn(parseSettings(JSON.parse(JSON.stringify(on)))), true);
  assert.equal("usageCounts" in withUsageCounts(on, false), false, "off is stored as nothing");
  assert.equal(syncedSettings(on).usageCounts, true);
});

test("the words: the switch and what it says, as decided (D6)", () => {
  assert.equal(USAGE_SWITCH_LABEL, "Send anonymous usage counts");
  assert.deepEqual(
    [...USAGE_TEXTS],
    [
      "With this on, tapping Start sends the route profile, bike type, elevator setting and stations where the route says to get on and off.",
      "Even with this off, Velobahn counts searches, including failed searches and those with no results.",
      "We store daily totals in Frankfurt (EU) without identifiers, IP addresses, street addresses or coordinates. We use no cookies. We delete station totals below five the next night.",
    ],
  );
});
