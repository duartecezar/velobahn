// The bike ticket (v0.4.1, docs/decisions.md P7): the farthest fare zone a route's trains reach,
// with every stop counted, and what the app says for each "My bike ticket". Made-up stations for
// the rules; the real data at public stations.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ticketNote, VBB_BIKE_TICKETS_URL } from "../lib/bike-ticket";
import type { Itinerary, Leg } from "../lib/contract";
import { routeZone, withFareZone, zoneAt, zoneIndex, type ZoneRow } from "../lib/fare-zones";

// Stations along one line of latitude: Berlin up to 13.3, zone C to 13.6, beyond it after.
const LAT = 52.5;
const ROWS: ZoneRow[] = [
  [13.1, LAT, 0],
  [13.2, LAT, 0],
  [13.3, LAT, 0],
  [13.4, LAT, 1],
  [13.5, LAT, 1],
  [13.7, LAT, 2],
];
const index = zoneIndex(ROWS);
const T0 = Date.parse("2026-11-20T09:00:00Z");
const iso = (m: number) => new Date(T0 + m * 60_000).toISOString();
const stop = (lon: number) => ({ name: `Station ${lon}`, lat: LAT, lon });
const train = (from: number, to: number, via: number[] = []): Leg => ({
  mode: "TRANSIT",
  transitMode: "REGIONAL_RAIL",
  lineName: "RE1",
  from: stop(from),
  to: stop(to),
  startTime: iso(10),
  endTime: iso(30),
  durationSec: 1200,
  geometry: [
    [from, LAT],
    [to, LAT],
  ],
  stops: via.map(stop),
  realTime: false,
});
const bike = (from: number, to: number): Leg => ({ ...train(from, to), mode: "BIKE", transitMode: undefined, lineName: undefined, stops: undefined });
const route = (...legs: Leg[]): Itinerary => ({ startTime: iso(0), endTime: iso(40), durationSec: 2400, transfers: 0, legs });

test("zones: inside Berlin, entering C, passing through C, beyond; stops far from any station say nothing", () => {
  assert.equal(zoneAt(index, stop(13.2)), "AB");
  assert.equal(zoneAt(index, { lat: LAT + 0.0015, lon: 13.4 }), "C", "a stop 170 m from its station");
  assert.equal(zoneAt(index, { lat: LAT + 0.01, lon: 13.4 }), null, "a stop 1 km from any station");
  assert.equal(routeZone(route(bike(13.0, 13.1), train(13.1, 13.3, [13.2])), index), "AB");
  assert.equal(routeZone(route(train(13.2, 13.4)), index), "C");
  // Through zone C and back into Berlin (an intermediate stop in C): C.
  assert.equal(routeZone(route(train(13.1, 13.3, [13.5]), bike(13.3, 13.31)), index), "C");
  assert.equal(routeZone(route(train(13.3, 13.5), train(13.5, 13.7)), index), "beyond");
  // A ride without trains, or trains at stops no station is near: no zone.
  assert.equal(routeZone(route(bike(13.1, 13.7)), index), null);
  assert.equal(routeZone(route(train(13.0, 12.9)), index), null);
  assert.equal(withFareZone(route(train(13.2, 13.4)), index).fareZone, "C");
  assert.equal("fareZone" in withFareZone(route(bike(13.1, 13.7)), index), false);
});

test("zones in the real data, at public stations: Berlin AB, Potsdam, Erkner and BER zone C, Fürstenwalde beyond", () => {
  const real = zoneIndex(JSON.parse(readFileSync(new URL("../lib/server/data/fare-zones.json", import.meta.url), "utf8")).stations);
  const at = (lat: number, lon: number) => zoneAt(real, { lat, lon });
  assert.equal(at(52.5215, 13.4114), "AB"); // S+U Alexanderplatz
  assert.equal(at(52.4097, 13.3082), "AB"); // S Lichterfelde Süd, at the city boundary
  assert.equal(at(52.3917, 13.0667), "C"); // S Potsdam Hbf
  assert.equal(at(52.4277, 13.7522), "C"); // S Erkner
  assert.equal(at(52.3644, 13.5108), "C"); // S Flughafen BER, opened after the zone list was made
  assert.equal(at(52.3539, 14.0626), "beyond"); // Fürstenwalde (Spree)
});

test("the three bike tickets: what each route needs said, once per route", () => {
  const ab = route(train(13.1, 13.3));
  const c = { ...route(train(13.2, 13.4)), fareZone: "C" as const };
  const beyond = { ...route(train(13.3, 13.7)), fareZone: "beyond" as const };
  const bikeOnly = route(bike(13.1, 13.7));
  // None: always the requirement, with the zones, the fine and the VBB's page.
  assert.deepEqual(ticketNote({ ...ab, fareZone: "AB" }, "none"), { text: "🎫 Bike ticket required (zone AB)", none: true });
  assert.deepEqual(ticketNote(ab, "none"), { text: "🎫 Bike ticket required (zone AB)", none: true }, "an unknown zone counts as AB");
  assert.equal(ticketNote(c, "none")?.text, "🎫 Bike ticket required (zone ABC)");
  assert.equal(ticketNote(beyond, "none")?.text, "🎫 Bike ticket required (beyond Berlin ABC: check the VBB fare)");
  // AB: only when the trains reach zone C or beyond.
  assert.equal(ticketNote({ ...ab, fareZone: "AB" }, "AB"), null);
  assert.deepEqual(ticketNote(c, "AB"), { text: "🎫 Zone C: your AB bike ticket needs an extension", none: false });
  assert.equal(ticketNote(beyond, "AB")?.text, "🎫 Outside Berlin ABC: check the VBB fare");
  // ABC: only beyond it.
  assert.equal(ticketNote(c, "ABC"), null);
  assert.equal(ticketNote(beyond, "ABC")?.text, "🎫 Outside Berlin ABC: check the VBB fare");
  // No train, no ticket.
  assert.equal(ticketNote(bikeOnly, "none"), null);
  assert.ok(VBB_BIKE_TICKETS_URL.startsWith("https://www.vbb.de/"));
});
