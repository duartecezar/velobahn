// The History as a CSV: quoting, the BOM, the totals row, the period and work filters, and no file
// for an empty period. Made-up trips and places; times in the phone's own zone, as in History.
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatKm, markWork, parseHistory, type TripRecord } from "../lib/history";
import { csvField, periodSlug, tripsCsv } from "../lib/trips-csv";

/** A trip on a local day and time, `min` minutes long. */
function trip(id: string, [y, mo, d, h, mi]: number[], min: number, extra: Partial<TripRecord> = {}): TripRecord {
  const start = new Date(y, mo - 1, d, h, mi);
  return {
    id,
    from: "Place A",
    to: "Place B",
    startedAt: start.toISOString(),
    endedAt: new Date(start.getTime() + min * 60_000).toISOString(),
    arrived: true,
    bikeM: 3240,
    transitM: 0,
    transitMin: 0,
    lines: [],
    ...extra,
  };
}

const NOW = new Date(2026, 10, 23, 12, 0).getTime(); // 23 November 2026, noon
const rowsOf = (text: string) => text.replace(/^﻿/, "").split("\r\n").slice(0, -1);

test("csv: one row per trip, oldest first, with the columns asked for", () => {
  const records = [
    trip("b", [2026, 11, 20, 17, 45], 31, { bikeM: 2050, transitM: 6420, transitMin: 14, lines: ["S7", "U8"], work: true }),
    trip("a", [2026, 11, 3, 8, 5], 24),
  ];
  const csv = tripsCsv(records, { period: "this-month", workOnly: false, nowMs: NOW })!;
  const rows = rowsOf(csv.text);
  assert.equal(rows[0], "Date,Start,End,From,To,Bike km,Train km,Total km,Duration (min),Lines,Work trip");
  assert.equal(rows[1], "2026-11-03,08:05,08:29,Place A,Place B,3.2,0.0,3.2,24,,no");
  assert.equal(rows[2], "2026-11-20,17:45,18:16,Place A,Place B,2.1,6.4,8.5,31,S7; U8,yes");
  // The same tenths as History shows.
  assert.equal(formatKm(2050), "2.1 km");
  assert.equal(csv.trips, 2);
  assert.equal(csv.name, "trips-2026-11.csv");
});

test("csv: UTF-8 with its BOM and CRLF line ends, umlauts kept", () => {
  const csv = tripsCsv([trip("a", [2026, 11, 3, 8, 5], 24, { to: "Werkstatt Süd" })], { period: "all", workOnly: false, nowMs: NOW })!;
  assert.equal(csv.text.charCodeAt(0), 0xfeff);
  assert.ok(csv.text.endsWith("\r\n"));
  assert.ok(!/[^\r]\n/.test(csv.text));
  assert.ok(csv.text.includes(",Werkstatt Süd,"));
  assert.equal(new TextEncoder().encode(csv.text).slice(0, 3).join(","), "239,187,191");
});

test("csv: RFC 4180 quoting for commas, quotes and line breaks; a formula start is kept as text", () => {
  assert.equal(csvField("Place A"), "Place A");
  assert.equal(csvField("Yard 2, back door"), '"Yard 2, back door"');
  assert.equal(csvField('The "Old" Mill'), '"The ""Old"" Mill"');
  assert.equal(csvField("two\nlines"), '"two\nlines"');
  assert.equal(csvField("=1+2"), "'=1+2");
  assert.equal(csvField("-ish, place"), '"\'-ish, place"');
  const csv = tripsCsv([trip("a", [2026, 11, 3, 8, 5], 24, { from: "Yard 2, back door", to: 'The "Old" Mill' })], {
    period: "all",
    workOnly: false,
    nowMs: NOW,
  })!;
  assert.ok(rowsOf(csv.text)[1].includes(',"Yard 2, back door","The ""Old"" Mill",'));
});

test("csv: a totals row that adds up what the rows show", () => {
  const records = [
    trip("a", [2026, 11, 3, 8, 5], 24, { bikeM: 1049 }),
    trip("b", [2026, 11, 4, 8, 5], 26, { bikeM: 1049, transitM: 5551, lines: ["S1"] }),
    trip("c", [2026, 11, 5, 8, 5], 10, { bikeM: 1049 }),
  ];
  const rows = rowsOf(tripsCsv(records, { period: "this-month", workOnly: false, nowMs: NOW })!.text);
  // 1.0 + 1.0 + 1.0 on the bike (not 3.1 from 3147 m), 5.6 by train, 60 minutes.
  assert.equal(rows.at(-1), "Total,,,,,3.0,5.6,8.6,60,,");
  assert.equal(rows.length, 1 + 3 + 1);
});

test("csv: the period, by when each trip started, in the phone's time", () => {
  const records = [
    trip("oct-last", [2026, 10, 31, 23, 50], 20),
    trip("nov-first", [2026, 11, 1, 0, 10], 20),
    trip("nov", [2026, 11, 20, 9, 0], 20),
    trip("2025", [2025, 12, 31, 18, 0], 20),
    trip("2024", [2024, 6, 1, 9, 0], 20),
  ];
  const ids = (period: Parameters<typeof tripsCsv>[1]["period"]) =>
    rowsOf(tripsCsv(records, { period, workOnly: false, nowMs: NOW })?.text ?? "").length - 2;
  assert.equal(ids("this-month"), 2);
  assert.equal(ids("last-month"), 1);
  assert.equal(ids("this-year"), 3);
  assert.equal(ids("last-year"), 1);
  assert.equal(ids("all"), 5);
  assert.equal(periodSlug("last-month", NOW), "2026-10");
  assert.equal(periodSlug("last-year", NOW), "2025");
  // January: last month is December of last year.
  assert.equal(periodSlug("last-month", new Date(2027, 0, 5).getTime()), "2026-12");
  assert.equal(tripsCsv(records, { period: "all", workOnly: false, nowMs: NOW })!.name, "trips-all.csv");
});

test("csv: work trips only, marked in the trip's detail and kept with it", () => {
  let records = [trip("a", [2026, 11, 3, 8, 5], 24), trip("b", [2026, 11, 4, 8, 5], 24)];
  records = markWork(records, "b", true);
  assert.equal(records[1].work, true);
  assert.equal(records[0].work, undefined);
  // Kept through storage: what is read back still knows.
  assert.equal(parseHistory(JSON.parse(JSON.stringify(records)))[1].work, true);
  const csv = tripsCsv(records, { period: "this-month", workOnly: true, nowMs: NOW })!;
  assert.equal(csv.trips, 1);
  assert.equal(csv.name, "work-trips-2026-11.csv");
  assert.ok(rowsOf(csv.text)[1].endsWith(",yes"));
  // Unmarked again: no work flag left behind.
  assert.equal("work" in markWork(records, "b", false)[1], false);
});

test("csv: nothing in the period, no file", () => {
  const records = [trip("a", [2026, 9, 3, 8, 5], 24)];
  assert.equal(tripsCsv(records, { period: "this-month", workOnly: false, nowMs: NOW }), null);
  assert.equal(tripsCsv(records, { period: "all", workOnly: true, nowMs: NOW }), null);
  assert.equal(tripsCsv([], { period: "all", workOnly: false, nowMs: NOW }), null);
});
