// The History as a CSV file, built on the phone (no server, no call): one row per trip and a
// totals row, for claiming the bike as a work expense. Times are the phone's, as in History.

import type { TripRecord } from "./history";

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
] as const;

/** The trips started within the period, in the phone's time; null for all. */
export function periodRange(period: ExportPeriod, nowMs: number): { fromMs: number; toMs: number } | null {
  const now = new Date(nowMs);
  const [y, m] = [now.getFullYear(), now.getMonth()];
  const at = (year: number, month: number) => new Date(year, month, 1).getTime();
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
  const from = new Date(range.fromMs);
  const month = period.endsWith("month") ? `-${String(from.getMonth() + 1).padStart(2, "0")}` : "";
  return `${from.getFullYear()}${month}`;
}

const pad = (n: number) => String(n).padStart(2, "0");
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * One field, RFC 4180: in quotes when it holds a comma, a quote or a line break, quotes doubled.
 * A text starting like a formula (=, +, -, @) gets a ' first, so a spreadsheet shows it as text.
 */
export function csvField(value: string): string {
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Tenths of a kilometre, so the totals add up to what each row shows. */
const tenths = (m: number) => Math.round(m / 100);
const km = (t: number) => (t / 10).toFixed(1);
const minutes = (trip: TripRecord) => Math.max(0, Math.round((Date.parse(trip.endedAt) - Date.parse(trip.startedAt)) / 60_000));

export interface CsvFile {
  name: string;
  /** UTF-8 text with its BOM, so spreadsheets read umlauts right; CRLF line ends. */
  text: string;
  trips: number;
}

/** The CSV of the chosen trips, oldest first, with a totals row; null when there is none to export. */
export function tripsCsv(records: TripRecord[], options: { period: ExportPeriod; workOnly: boolean; nowMs: number }): CsvFile | null {
  const range = periodRange(options.period, options.nowMs);
  const trips = records
    .filter((r) => {
      const ms = Date.parse(r.startedAt);
      return (!range || (ms >= range.fromMs && ms < range.toMs)) && (!options.workOnly || r.work === true);
    })
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  if (trips.length === 0) return null;

  const total = { bike: 0, train: 0, all: 0, min: 0 };
  const rows = trips.map((trip) => {
    const start = new Date(trip.startedAt);
    const [bike, train, all] = [tenths(trip.bikeM), tenths(trip.transitM), tenths(trip.bikeM) + tenths(trip.transitM)];
    const min = minutes(trip);
    Object.assign(total, { bike: total.bike + bike, train: total.train + train, all: total.all + all, min: total.min + min });
    return [
      localDate(start),
      localTime(start),
      localTime(new Date(trip.endedAt)),
      trip.from,
      trip.to,
      km(bike),
      km(train),
      km(all),
      String(min),
      trip.lines.join("; "),
      trip.work ? "yes" : "no",
    ];
  });
  const totals = ["Total", "", "", "", "", km(total.bike), km(total.train), km(total.all), String(total.min), "", ""];
  const lines = [[...CSV_COLUMNS], ...rows, totals].map((row) => row.map(csvField).join(","));
  const slug = periodSlug(options.period, options.nowMs);
  return {
    name: `${options.workOnly ? "work-trips" : "trips"}-${slug}.csv`,
    text: `﻿${lines.join("\r\n")}\r\n`,
    trips: trips.length,
  };
}
