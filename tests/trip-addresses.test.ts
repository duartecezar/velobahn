// The CSV for the tax office (owner, 2026-11-29): street addresses in From and To, saved names in
// Notes, addresses found for older trips, and marking a period's trips as work trips at once.
// Made-up places and addresses only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAddress, placeAddress } from "../lib/address";
import type { LatLon, Place } from "../lib/contract";
import { markWorkAll, parseHistory, withAddresses, type TripRecord } from "../lib/history";
import type { SavedPlace } from "../lib/saved-places";
import { exportLookup, findAddresses, MAX_LOOKUPS } from "../lib/trip-addresses";
import { tripsCsv, tripsInPeriod } from "../lib/trips-csv";

const NOW = Date.parse("2026-11-23T12:00:00+01:00");
const rowsOf = (text: string) => text.replace(/^﻿/, "").split("\r\n").slice(0, -1);

function trip(id: string, day: number, extra: Partial<TripRecord> = {}): TripRecord {
  const start = Date.parse(`2026-11-${String(day).padStart(2, "0")}T08:05:00+01:00`);
  return {
    id,
    from: "Office",
    to: "Home",
    startedAt: new Date(start).toISOString(),
    endedAt: new Date(start + 24 * 60_000).toISOString(),
    arrived: true,
    bikeM: 3240,
    transitM: 0,
    transitMin: 0,
    lines: [],
    ...extra,
  };
}

const place = (name: string, extra: Partial<Place> = {}): Place => ({ id: `p-${name}`, kind: "address", name, lat: 52.53, lon: 13.38, ...extra });
const saved = (name: string, p: Place): SavedPlace => ({ id: `s-${name}`, name, place: p });

test("addresses as on a letter: 'Straße Nr, PLZ Ort', a street with no number is fine", () => {
  assert.equal(formatAddress({ street: "Musterstraße", houseNumber: "1", zip: "10115", city: "Berlin" }), "Musterstraße 1, 10115 Berlin");
  assert.equal(formatAddress({ street: "Musterstraße", zip: "10115", city: "Berlin" }), "Musterstraße, 10115 Berlin");
  assert.equal(formatAddress({ street: "Beispielweg", houseNumber: "5-7", city: "Berlin" }), "Beispielweg 5-7, Berlin");
  assert.equal(formatAddress({ street: "Beispielweg" }), "Beispielweg");
  assert.equal(formatAddress({ houseNumber: "1", zip: "10115", city: "Berlin" }), null);
  // From a place's own data: the address the server found, or an older address's name and detail.
  assert.equal(placeAddress(place("Musterstraße 1", { address: "Musterstraße 1, 10115 Berlin" })), "Musterstraße 1, 10115 Berlin");
  assert.equal(placeAddress(place("Musterstraße 1", { detail: "Mitte, 10115 Berlin" })), "Musterstraße 1, 10115 Berlin");
  assert.equal(placeAddress(place("Musterstraße 1", { detail: "10115 Berlin" })), "Musterstraße 1, 10115 Berlin");
  assert.equal(placeAddress(place("Musterstraße 1")), "Musterstraße 1");
  // A station or a point of interest without a street: looked up instead.
  assert.equal(placeAddress(place("S Somewhere", { kind: "stop", detail: "Mitte, 10115 Berlin" })), null);
  assert.equal(placeAddress(place("Beispiel Café", { kind: "place" })), null);
});

test("csv: From and To are street addresses, the saved names go to Notes", () => {
  const records = [
    trip("a", 3, { fromAddress: "Musterstraße 1, 10115 Berlin", toAddress: "Beispielweg 5, 10117 Berlin" }),
    trip("b", 4, { from: "Beispielweg 5", to: "S Somewhere", fromAddress: "Beispielweg 5, 10117 Berlin" }),
    trip("c", 5, { from: "-Studio", to: "Home", fromAddress: "Probeallee 9, 10119 Berlin", toAddress: "Musterstraße 1, 10115 Berlin" }),
  ];
  const csv = tripsCsv(records, { period: "this-month", workOnly: false, nowMs: NOW, savedNames: new Set(["Office", "Home", "-Studio"]) })!;
  const rows = rowsOf(csv.text);
  assert.ok(rows[0].endsWith(",Work trip,Notes"));
  assert.equal(rows[1], '2026-11-03,08:05,08:29,"Musterstraße 1, 10115 Berlin","Beispielweg 5, 10117 Berlin",3.2,0.0,3.2,24,,no,Office → Home');
  // No saved name: Notes empty. No address found for one end: its name stays.
  assert.equal(rows[2], '2026-11-04,08:05,08:29,"Beispielweg 5, 10117 Berlin",S Somewhere,3.2,0.0,3.2,24,,no,');
  // A name starting like a formula is kept as text in Notes too.
  assert.ok(rows[3].endsWith(",no,'-Studio → Home"));
  assert.equal(rows.at(-1), "Total,,,,,9.6,0.0,9.6,72,,,");
});

test("older trips: a saved place's own address, else the ends of the trace looked up once, else the name", async () => {
  const office = saved("Office", place("Musterstraße 1", { detail: "Mitte, 10115 Berlin" }));
  const station = saved("Club", place("S Somewhere", { kind: "stop", lat: 52.5, lon: 13.4 }));
  const track: TripRecord["track"] = [
    { kind: "bike", points: [[13.41, 52.51], [13.42, 52.512]] },
    { kind: "bike", points: [[13.43, 52.515], [13.44, 52.52]] },
  ];
  const records = [
    trip("a", 3), // Office → Home: Office saved, Home not saved and no trace.
    trip("b", 4, { from: "Your location", to: "Club", track }),
    trip("c", 5, { from: "Your location", to: "Elsewhere", track }), // the same start point: asked once
    trip("d", 6, { fromAddress: "Probeallee 9, 10119 Berlin", toAddress: "Beispielweg 5, 10117 Berlin" }),
  ];
  const asked: LatLon[] = [];
  const answers: Record<string, string | null> = {
    "52.5100,13.4100": "Beispielweg 5, 10117 Berlin",
    "52.5000,13.4000": "Bahnhofsplatz 1, 10178 Berlin",
    "52.5200,13.4400": null,
  };
  const lookup = async (at: LatLon) => {
    asked.push(at);
    return answers[`${at.lat.toFixed(4)},${at.lon.toFixed(4)}`] ?? null;
  };
  const found = await findAddresses(records, [office, station], lookup);
  assert.equal(asked.length, 3);
  assert.deepEqual(found.get("a"), { fromAddress: "Musterstraße 1, 10115 Berlin" });
  assert.deepEqual(found.get("b"), { fromAddress: "Beispielweg 5, 10117 Berlin", toAddress: "Bahnhofsplatz 1, 10178 Berlin" });
  assert.deepEqual(found.get("c"), { fromAddress: "Beispielweg 5, 10117 Berlin" });
  assert.equal(found.has("d"), false);
  // Kept with the trips, through storage, so the next export asks nothing.
  const kept = parseHistory(JSON.parse(JSON.stringify(withAddresses(records, found))));
  assert.equal(kept[1].toAddress, "Bahnhofsplatz 1, 10178 Berlin");
  assert.equal(kept[2].toAddress, undefined);
  asked.length = 0;
  await findAddresses(kept, [office, station], lookup);
  assert.equal(asked.length, 1, "only the end with no answer before");
  // The CSV: Elsewhere had no address, so its name stays.
  const rows = rowsOf(tripsCsv(kept, { period: "this-month", workOnly: false, nowMs: NOW, savedNames: new Set(["Office", "Club"]) })!.text);
  assert.ok(rows[3].includes(',"Beispielweg 5, 10117 Berlin",Elsewhere,'));
  assert.ok(rows[1].endsWith(",Office → Home"));
});

test("older trips: failures leave the names, and nothing more is asked once the day's searches are used up", async () => {
  const track = (lon: number): TripRecord["track"] => [{ kind: "bike", points: [[lon, 52.5], [lon + 0.01, 52.5]] }];
  const records = Array.from({ length: 10 }, (_, i) => trip(`t${i}`, 3 + i, { from: "Your location", to: "Elsewhere", track: track(13.3 + i * 0.02) }));
  let calls = 0;
  const failing = async () => {
    calls++;
    throw Object.assign(new Error("down"), { code: "upstream_error" });
  };
  assert.equal((await findAddresses(records, [], failing)).size, 0);
  assert.equal(calls, 20);
  calls = 0;
  const usedUp = async () => {
    calls++;
    throw Object.assign(new Error("limit"), { code: "rate_limited" });
  };
  assert.equal((await findAddresses(records, [], usedUp)).size, 0);
  assert.ok(calls <= 4, `${calls} asks after the limit`);
  // At most MAX_LOOKUPS points per export.
  const many = Array.from({ length: 40 }, (_, i) => trip(`m${i}`, 1 + (i % 20), { from: "x", to: "y", track: track(13 + i * 0.02) }));
  calls = 0;
  await findAddresses(many, [], async () => {
    calls++;
    return null;
  });
  assert.equal(calls, MAX_LOOKUPS);
  // The CSV with no addresses at all: the names, as before.
  const rows = rowsOf(tripsCsv(records, { period: "this-month", workOnly: false, nowMs: NOW })!.text);
  assert.ok(rows[1].includes(",Your location,Elsewhere,"));
});

test("marking a period's trips as work trips at once, saved on the trips", () => {
  const records = [trip("a", 3), trip("b", 4, { work: true }), trip("c", 5), trip("old", 1, { startedAt: "2026-10-30T07:05:00Z", endedAt: "2026-10-30T07:29:00Z" })];
  const period = tripsInPeriod(records, "this-month", NOW);
  assert.deepEqual(period.map((t) => t.id), ["a", "b", "c"]);
  const all = markWorkAll(records, new Set(period.map((t) => t.id)), true);
  assert.deepEqual(all.map((t) => t.work === true), [true, true, true, false]);
  // An unchanged trip stays the same object.
  assert.equal(all[1], records[1]);
  const stored = parseHistory(JSON.parse(JSON.stringify(all)));
  assert.equal(tripsCsv(stored, { period: "this-month", workOnly: true, nowMs: NOW })!.trips, 3);
  const none = markWorkAll(stored, new Set(period.map((t) => t.id)), false);
  assert.equal(none.filter((t) => "work" in t).length, 0);
  assert.equal(tripsCsv(none, { period: "this-month", workOnly: true, nowMs: NOW }), null);
  // One unticked in the list.
  assert.deepEqual(markWorkAll(all, new Set(["b"]), false).map((t) => t.work === true), [true, false, true, false]);
});


test("one export keeps its 60-lookup budget across periods and shares pending answers", async () => {
  let calls = 0;
  const lookup = exportLookup(async () => { calls++; return "Musterstraße 1"; });
  const batch = (offset: number) => Array.from({ length: 20 }, (_, i) => trip(`b${offset + i}`, 3, {
    from: "Start", to: "End", track: [{ kind: "bike", points: [[13 + (offset + i) * 0.02, 52.5], [13.01 + (offset + i) * 0.02, 52.5]] }],
  }));
  const first = findAddresses(batch(0), [], lookup);
  const repeated = findAddresses(batch(0), [], lookup);
  assert.equal((await first).size, 20);
  assert.equal((await repeated).size, 20);
  assert.equal(calls, 40);
  await findAddresses(batch(20), [], lookup);
  assert.equal(calls, MAX_LOOKUPS);
  await findAddresses(batch(40), [], lookup);
  assert.equal(calls, MAX_LOOKUPS);
});

test("changing the export period stops queued lookups but retains completed addresses", async () => {
  const controller = new AbortController();
  let calls = 0;
  const records = Array.from({ length: 10 }, (_, i) => trip(`c${i}`, 3, {
    track: [{ kind: "bike", points: [[13 + i * 0.02, 52.5], [13.01 + i * 0.02, 52.5]] }],
  }));
  const found = await findAddresses(records, [], async () => {
    calls++;
    controller.abort();
    return "Musterstraße 1";
  }, undefined, controller.signal);
  assert.equal(calls, 1);
  assert.equal(found.get("c0")?.fromAddress, "Musterstraße 1");
});

test("a quota refusal prevents further lookups after changing the export period", async () => {
  let calls = 0;
  const lookup = exportLookup(async () => { calls++; throw Object.assign(new Error("limit"), { code: "rate_limited" }); });
  await assert.rejects(lookup({ lat: 52.5, lon: 13 }));
  assert.equal(await lookup({ lat: 52.6, lon: 13 }), null);
  assert.equal(calls, 1);
});
