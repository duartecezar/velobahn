// The History as a CSV file, built on the phone: one row per trip and a totals row, for claiming
// the bike as a work expense. From and To are street addresses, which the tax office can place;
// the saved names ("Office → Home") go to Notes (lib/trip-addresses.ts finds the addresses).
// Times and periods use Europe/Berlin, independent of the phone.

import { movingMin, type TripRecord } from "./history";

export type ExportPeriod = "this-month" | "last-month" | "this-year" | "last-year" | "all";

export const EXPORT_PERIODS: { id: ExportPeriod; label: string }[] = [
  { id: "this-month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "this-year", label: "This year" },
  { id: "last-year", label: "Last year" },
  { id: "all", label: "All" },
];

export const CSV_COLUMNS = [
  "Date",
  "Start",
  "End",
  "From",
  "To",
  "Bike km",
  "Train km",
  "Total km",
  "Duration (min)",
  "Lines",
  "Work trip",
  "Notes",
] as const;

const berlinClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const berlinParts = (ms: number) => Object.fromEntries(berlinClock.formatToParts(ms).map((p) => [p.type, p.value]));

/** The trips started within the period in Berlin; null for all. */
export function periodRange(period: ExportPeriod, nowMs: number): { fromMs: number; toMs: number } | null {
  const now = berlinParts(nowMs);
  const [y, m] = [Number(now.year), Number(now.month) - 1];
  const at = (year: number, month: number) => {
    const utc = Date.UTC(year, month, 1);
    const p = berlinParts(utc);
    const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
    // The offset at the first of the month is also the offset at its Berlin midnight.
    return utc - (local - utc);
  };
  switch (period) {
    case "this-month":
      return { fromMs: at(y, m), toMs: at(y, m + 1) };
    case "last-month":
      return { fromMs: at(y, m - 1), toMs: at(y, m) };
    case "this-year":
      return { fromMs: at(y, 0), toMs: at(y + 1, 0) };
    case "last-year":
      return { fromMs: at(y - 1, 0), toMs: at(y, 0) };
    case "all":
      return null;
  }
}

/** "2026-11", "2026" or "all", for the file's name. */
export function periodSlug(period: ExportPeriod, nowMs: number): string {
  const range = periodRange(period, nowMs);
  if (!range) return "all";
  const from = berlinParts(range.fromMs);
  return `${from.year}${period.endsWith("month") ? `-${from.month}` : ""}`;
}

/**
 * One field, RFC 4180: in quotes when it holds a comma, a quote or a line break, quotes doubled.
 * A text starting like a formula (=, +, -, @) gets a ' first, so a spreadsheet shows it as text.
 */
export function csvField(value: string, isText = true): string {
  const text = isText && /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Tenths of a kilometre, so the totals add up to what each row shows. */
const tenths = (m: number) => Math.round(m / 100);
const km = (t: number) => (t / 10).toFixed(1);
/** Moving time: a paused trip's pauses are left out. */
const minutes = (trip: TripRecord) => Math.max(0, Math.round(movingMin(trip)));

export interface CsvFile {
  name: string;
  /** UTF-8 text with its BOM, so spreadsheets read umlauts right; CRLF line ends. */
  text: string;
  trips: number;
}

/** The trips started within the period, oldest first. */
export function tripsInPeriod(records: TripRecord[], period: ExportPeriod, nowMs: number): TripRecord[] {
  const range = periodRange(period, nowMs);
  return records
    .filter((r) => {
      const ms = Date.parse(r.startedAt);
      return !range || (ms >= range.fromMs && ms < range.toMs);
    })
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
}

/** "Office → Home" when either end was called by a saved place's name; else nothing. */
export function notesOf(trip: Pick<TripRecord, "from" | "to">, savedNames: ReadonlySet<string>): string {
  return savedNames.has(trip.from) || savedNames.has(trip.to) ? `${trip.from} → ${trip.to}` : "";
}

/**
 * The CSV of the chosen trips, oldest first, with a totals row; null when there is none to export.
 * `savedNames`: the names of the saved places, for Notes.
 */
export function tripsCsv(
  records: TripRecord[],
  options: { period: ExportPeriod; workOnly: boolean; nowMs: number; savedNames?: ReadonlySet<string> },
): CsvFile | null {
  const trips = tripsInPeriod(records, options.period, options.nowMs).filter((r) => !options.workOnly || r.work === true);
  if (trips.length === 0) return null;
  const savedNames = options.savedNames ?? new Set<string>();

  const total = { bike: 0, train: 0, all: 0, min: 0 };
  const rows = trips.map((trip) => {
    const start = berlinParts(Date.parse(trip.startedAt));
    const end = berlinParts(Date.parse(trip.endedAt));
    const [bike, train] = [tenths(trip.bikeM), tenths(trip.transitM)];
    const all = bike + train;
    const min = minutes(trip);
    Object.assign(total, { bike: total.bike + bike, train: total.train + train, all: total.all + all, min: total.min + min });
    return [
      `${start.year}-${start.month}-${start.day}`,
      `${start.hour}:${start.minute}`,
      `${end.hour}:${end.minute}`,
      // A trip without an address found keeps its name.
      trip.fromAddress ?? trip.from,
      trip.toAddress ?? trip.to,
      km(bike),
      km(train),
      km(all),
      String(min),
      trip.lines.join("; "),
      trip.work ? "yes" : "no",
      notesOf(trip, savedNames),
    ];
  });
  const totals = ["Total", "", "", "", "", km(total.bike), km(total.train), km(total.all), String(total.min), "", "", ""];
  const lines = [[...CSV_COLUMNS], ...rows, totals].map((row) => row.map((value, i) => csvField(value, i < 5 || i > 8)).join(","));
  const slug = periodSlug(options.period, options.nowMs);
  return {
    name: `${options.workOnly ? "work-trips" : "trips"}-${slug}.csv`,
    text: `﻿${lines.join("\r\n")}\r\n`,
    trips: trips.length,
  };
}
