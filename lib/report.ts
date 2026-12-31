// "Report a problem" (v0.8.0, docs/decisions.md P12): free text and the app version, and, only when
// the rider ticks the box, the search on the screen: the names shown for from and to and the routes
// shown, never a coordinate. Sent to our server (lib/server/report.ts), which keeps it in Frankfurt
// for 180 days and stores no IP. This file is the part without network: the words, the limits, the
// search as it is attached, and the server's check of what arrives.

import { containsCoordinate } from "./place-name";
import type { Itinerary } from "./contract";

export const REPORT_MAX_CHARS = 1000;
/** Kept short: a report is a few routes, not the whole search. */
export const REPORT_MAX_ROUTES = 8;
export const REPORT_MAX_LEGS = 12;
export const REPORT_MAX_NAME_CHARS = 80;
/** A report's body, its search included, as the server takes it. */
export const REPORT_MAX_BODY_CHARS = 24_000;

// The words (v0.9.0, D4 and D5): what the report keeps, under the box in both cases; the help under
// the text; what attaching adds, read from the attachment itself.
export const REPORT_PRIVACY =
  "Stored in Frankfurt (EU) for 180 days, then deleted. We keep your report and the app version. We don’t store your IP address with the report.";
export const REPORT_HELP = "Leave out your name and address.";
export const REPORT_ATTACH_LABEL = "Attach this search";
export const REPORT_SENDING = "Sending…";
export const REPORT_SENT = "Thanks. Your report was sent.";
export const REPORT_ERRORS = {
  limited: "Too many reports today. Try again tomorrow.",
  failed: "Couldn\u2019t send the report. Check your connection and try again.",
  offline: "You’re offline. Reconnect and tap Send.",
} as const;

/** "1000 / 1000": the characters used, as the field counts them. */
export const reportCount = (text: string) => `${text.length} / ${REPORT_MAX_CHARS}`;
/** "S Westend → Mauerpark": the two names the attachment carries. */
export const reportPlaces = (search: ReportSearch) => `${search.from} → ${search.to}`;
/** What the attachment holds besides the names: its own number of routes (at most 8, not all shown). */
export function reportIncludes(search: ReportSearch): string {
  const n = search.routes.length;
  return `Includes these place names and ${n === 1 ? "1 route" : `${n} routes`} with times and leg details.`;
}

/** One leg as the card shows it: how, which line, from and to which names, how long. */
export interface ReportLeg {
  mode: string;
  line?: string;
  from: string;
  to: string;
  durationSec: number;
}

/** One route as shown: its profiles (e.g. "fastest"), when it leaves and arrives, its legs. */
export interface ReportRoute {
  profiles: string[];
  startTime: string;
  endTime: string;
  legs: ReportLeg[];
}

/** The search on the screen, as a report attaches it. */
export interface ReportSearch {
  from: string;
  to: string;
  routes: ReportRoute[];
}

export interface ReportBody {
  text: string;
  version: string;
  search?: ReportSearch;
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The search as attached: the names and the routes shown, the first few, and no place's coordinates. */
export function reportSearch(from: string, to: string, routes: Itinerary[]): ReportSearch {
  return {
    from: cut(from, REPORT_MAX_NAME_CHARS),
    to: cut(to, REPORT_MAX_NAME_CHARS),
    routes: routes.slice(0, REPORT_MAX_ROUTES).map((it) => ({
      profiles: [...(it.profiles ?? [])],
      startTime: it.startTime,
      endTime: it.endTime,
      legs: it.legs.slice(0, REPORT_MAX_LEGS).map((leg) => ({
        mode: leg.transitMode ?? leg.mode,
        ...(leg.lineName ? { line: cut(leg.lineName, 20) } : {}),
        from: cut(leg.from.name, REPORT_MAX_NAME_CHARS),
        to: cut(leg.to.name, REPORT_MAX_NAME_CHARS),
        durationSec: Math.round(leg.durationSec),
      })),
    })),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Something like a coordinate ("52.5208", "13,28476"): never kept, even inside a name. */
const name = (v: unknown, max = REPORT_MAX_NAME_CHARS): string | null =>
  typeof v === "string" && v.length > 0 && v.length <= max && !containsCoordinate(v) ? v : null;
const isTime = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v));
const MODE = /^[A-Z_]{2,24}$/;
const PROFILE = /^[a-z]{1,12}$/;
export const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/**
 * What the server keeps of a report's search: rebuilt field by field from what it expects, so
 * nothing else (a coordinate, an id) gets through. Null when it isn't a search.
 */
export function readReportSearch(v: unknown): ReportSearch | null {
  if (!isRecord(v) || !Array.isArray(v.routes) || v.routes.length > REPORT_MAX_ROUTES) return null;
  const from = name(v.from);
  const to = name(v.to);
  if (!from || !to) return null;
  const routes: ReportRoute[] = [];
  for (const r of v.routes) {
    if (!isRecord(r) || !Array.isArray(r.legs) || r.legs.length > REPORT_MAX_LEGS || !isTime(r.startTime) || !isTime(r.endTime)) return null;
    const profiles = Array.isArray(r.profiles) ? r.profiles : [];
    if (profiles.length > 3 || !profiles.every((p) => typeof p === "string" && PROFILE.test(p))) return null;
    const legs: ReportLeg[] = [];
    for (const l of r.legs) {
      if (!isRecord(l)) return null;
      const legFrom = name(l.from);
      const legTo = name(l.to);
      const line = l.line === undefined ? undefined : name(l.line, 20);
      const sec = l.durationSec;
      if (typeof l.mode !== "string" || !MODE.test(l.mode) || !legFrom || !legTo || line === null) return null;
      if (typeof sec !== "number" || !Number.isInteger(sec) || sec < 0 || sec > 48 * 3600) return null;
      legs.push({ mode: l.mode, ...(line ? { line } : {}), from: legFrom, to: legTo, durationSec: sec });
    }
    routes.push({ profiles: profiles as string[], startTime: r.startTime, endTime: r.endTime, legs });
  }
  return { from, to, routes };
}

/** A report as the server keeps it, or null: text of 1–1000 characters, a version, maybe a search. */
export function readReport(v: unknown): ReportBody | null {
  if (!isRecord(v)) return null;
  const text = typeof v.text === "string" ? v.text.trim() : "";
  if (text.length === 0 || text.length > REPORT_MAX_CHARS) return null;
  if (typeof v.version !== "string" || !VERSION.test(v.version)) return null;
  if (v.search === undefined || v.search === null) return { text, version: v.version };
  const search = readReportSearch(v.search);
  return search ? { text, version: v.version, search } : null;
}
