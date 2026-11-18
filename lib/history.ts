// Trip history: where the rider went, when, how far by bike and by train, and the time the
// bike saved. It shows where the owner has been, so it stays in this browser's localStorage
// only, like saved places (docs/decisions.md P10); nothing of it is sent anywhere.

import type { Itinerary, Leg } from "./contract";
import { cumulativeDistances, distanceM, type LonLat } from "./geo";

/** A fix less precise than this doesn't count towards the distance ridden (as for leaving the route). */
const PRECISE_FIX_M = 50;
/** Movement below this is GPS wandering around a standing rider, not riding. */
const MIN_STEP_M = 10;
/** Faster than this (about 54 km/h) between two fixes is a jump of the GPS, or a car, not a bike. */
const MAX_BIKE_MPS = 15;
/** Over a gap of minutes (the app in the background), a bike averages less than this (about 25 km/h). */
const MAX_BIKE_AVERAGE_MPS = 7;
/** A gap longer than this between fixes is judged by the average, not the top speed. */
const LONG_GAP_S = 60;
/** Ended by hand, a trip is kept only after riding this far by bike, or this far by train. */
export const MIN_BIKE_M = 300;
export const MIN_TRANSIT_M = 1000;
/** The newest trips kept; older ones go first. */
const MAX_RECORDS = 500;
const STORAGE_KEY = "bike-project:history:v1";

/** One train or bus leg ridden, whole or in part. */
export interface RiddenLine {
  /** The line and its departure, so a leg isn't counted twice. */
  key: string;
  line: string;
  /** Metres and minutes ridden, by the route. */
  m: number;
  min: number;
}

/** A trip being ridden, kept with the trip so a reload doesn't lose it. */
export interface TripLog {
  startedAt: number;
  from: string;
  to: string;
  /** Metres by bike, from the GPS. */
  bikeM: number;
  /** The last counted position, and when the last precise fix came; none on a train. */
  anchor?: { at: LonLat; ms: number };
  lines: RiddenLine[];
  /** Minutes without a bike, for the time saved: undefined until asked, null if unknown. */
  withoutBikeMin?: number | null;
}

export interface TripRecord {
  id: string;
  from: string;
  to: string;
  /** ISO 8601. */
  startedAt: string;
  endedAt: string;
  /** True when the trip ended by arriving, false when ended by hand. */
  arrived: boolean;
  bikeM: number;
  transitM: number;
  transitMin: number;
  lines: string[];
  /** Minutes the bike saved against public transport and walking; negative if it cost time. Unknown when absent. */
  savedMin?: number;
}

export function startLog(from: string, to: string, nowMs: number): TripLog {
  return { startedAt: nowMs, from, to, bikeM: 0, lines: [] };
}

function legLength(leg: Leg): number {
  return leg.distanceM ?? cumulativeDistances(leg.geometry).at(-1) ?? 0;
}

const lineKey = (leg: Leg) => `${leg.lineName ?? "Train"}@${leg.startTime}`;

function rideLine(lines: RiddenLine[], leg: Leg, share: number): RiddenLine[] {
  const key = lineKey(leg);
  const ridden: RiddenLine = {
    key,
    line: leg.lineName ?? "Train",
    m: Math.round(legLength(leg) * share),
    min: Math.round((leg.durationSec / 60) * share),
  };
  const old = lines.find((l) => l.key === key);
  if (!old) return [...lines, ridden];
  // Progress along a line only grows.
  return old.m >= ridden.m ? lines : lines.map((l) => (l.key === key ? ridden : l));
}

export interface LogFix {
  at: LonLat;
  accuracyM: number;
  ms: number;
  /** Where the trip says the rider is. */
  legIndex: number;
  alongM: number;
}

/**
 * One more GPS fix. On a bike or push leg the distance grows by the way actually moved,
 * leaving out imprecise fixes, wandering while standing and jumps. On a train it doesn't:
 * the train's share of its leg is counted by the route instead. A train passed with no fix
 * on it (the app was in the background) counts whole when the way since the last fix was
 * too fast for a bike; at bike speed the rider rode instead, and it counts as riding.
 */
export function logFix(log: TripLog, itinerary: Itinerary, fix: LogFix): TripLog {
  const leg = itinerary.legs[fix.legIndex];
  if (!leg) return log;
  const passed = itinerary.legs.slice(0, fix.legIndex).filter((l) => l.mode === "TRANSIT");
  const onIt = (l: Leg) => log.lines.some((r) => r.key === lineKey(l));
  // Trains the rider was on, now behind: they count whole.
  let lines = passed.filter(onIt).reduce((acc, l) => rideLine(acc, l, 1), log.lines);
  const unseen = passed.filter((l) => !onIt(l));

  if (leg.mode === "TRANSIT") {
    lines = unseen.reduce((acc, l) => rideLine(acc, l, 1), lines);
    const length = legLength(leg);
    lines = rideLine(lines, leg, length > 0 ? Math.min(1, fix.alongM / length) : 0);
    return { ...log, lines, anchor: undefined };
  }
  const same = (next: TripLog) => (next.lines === log.lines && next.bikeM === log.bikeM && next.anchor === log.anchor ? log : next);
  if (fix.accuracyM > PRECISE_FIX_M) return same({ ...log, lines });
  const anchor = log.anchor;
  if (!anchor) {
    lines = unseen.reduce((acc, l) => rideLine(acc, l, 1), lines);
    return { ...log, lines, anchor: { at: fix.at, ms: fix.ms } };
  }
  const moved = distanceM(anchor.at, fix.at);
  // Standing: the position stays, the time moves on, so a later jump isn't spread over the wait.
  if (moved < Math.max(MIN_STEP_M, fix.accuracyM)) return { ...log, lines, anchor: { at: anchor.at, ms: fix.ms } };
  const seconds = (fix.ms - anchor.ms) / 1000;
  const byBike = seconds > 0 && moved / seconds <= (seconds > LONG_GAP_S ? MAX_BIKE_AVERAGE_MPS : MAX_BIKE_MPS);
  if (!byBike) lines = unseen.reduce((acc, l) => rideLine(acc, l, 1), lines);
  return { ...log, lines, bikeM: byBike ? log.bikeM + moved : log.bikeM, anchor: { at: fix.at, ms: fix.ms } };
}

/**
 * The finished trip, or null if it isn't worth keeping: one started and ended by hand
 * without riding at least 300 m by bike or 1 km by train. An arrival always counts.
 */
export function finishLog(log: TripLog, nowMs: number, arrived: boolean, id: string): TripRecord | null {
  const transitM = log.lines.reduce((sum, l) => sum + l.m, 0);
  if (!arrived && log.bikeM < MIN_BIKE_M && transitM < MIN_TRANSIT_M) return null;
  const tookMin = (nowMs - log.startedAt) / 60_000;
  // Only a whole trip compares with the same trip without a bike.
  const savedMin = arrived && typeof log.withoutBikeMin === "number" ? Math.round(log.withoutBikeMin - tookMin) : undefined;
  return {
    id,
    from: log.from,
    to: log.to,
    startedAt: new Date(log.startedAt).toISOString(),
    endedAt: new Date(nowMs).toISOString(),
    arrived,
    bikeM: Math.round(log.bikeM),
    transitM,
    transitMin: log.lines.reduce((sum, l) => sum + l.min, 0),
    lines: [...new Set(log.lines.filter((l) => l.m > 0).map((l) => l.line))],
    ...(savedMin !== undefined ? { savedMin } : {}),
  };
}

export interface Totals {
  trips: number;
  bikeM: number;
  transitM: number;
  /** Over the trips whose time saved is known. */
  savedMin: number;
  savedKnown: number;
}

/** Monday 00:00 of this week, local time. */
export function weekStart(nowMs: number): number {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** The 1st of this month, 00:00 local time. */
export function monthStart(nowMs: number): number {
  const d = new Date(nowMs);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

/** Totals of the trips started since `fromMs`. */
export function totalsSince(records: TripRecord[], fromMs: number): Totals {
  const since = records.filter((r) => Date.parse(r.startedAt) >= fromMs);
  const known = since.filter((r) => r.savedMin !== undefined);
  return {
    trips: since.length,
    bikeM: since.reduce((sum, r) => sum + r.bikeM, 0),
    transitM: since.reduce((sum, r) => sum + r.transitM, 0),
    savedMin: known.reduce((sum, r) => sum + (r.savedMin ?? 0), 0),
    savedKnown: known.length,
  };
}

/** Newest first, at most MAX_RECORDS. */
export function addRecord(records: TripRecord[], record: TripRecord): TripRecord[] {
  return [record, ...records.filter((r) => r.id !== record.id)]
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, MAX_RECORDS);
}

function parseRecord(v: unknown): TripRecord | null {
  const r = v as Partial<TripRecord> | null;
  const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  if (
    !r ||
    typeof r.id !== "string" ||
    typeof r.from !== "string" ||
    typeof r.to !== "string" ||
    !Number.isFinite(Date.parse(r.startedAt ?? "")) ||
    !Number.isFinite(Date.parse(r.endedAt ?? "")) ||
    !num(r.bikeM) ||
    !num(r.transitM) ||
    !num(r.transitMin)
  ) {
    return null;
  }
  return {
    id: r.id,
    from: r.from,
    to: r.to,
    startedAt: r.startedAt!,
    endedAt: r.endedAt!,
    arrived: r.arrived === true,
    bikeM: r.bikeM!,
    transitM: r.transitM!,
    transitMin: r.transitMin!,
    lines: Array.isArray(r.lines) ? r.lines.filter((l): l is string => typeof l === "string") : [],
    ...(num(r.savedMin) ? { savedMin: r.savedMin } : {}),
  };
}

/** Damaged entries are dropped one at a time. */
export function parseHistory(v: unknown): TripRecord[] {
  return (Array.isArray(v) ? v : []).map(parseRecord).filter((r) => r !== null);
}

export function loadHistory(): TripRecord[] {
  try {
    return parseHistory(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

export function storeHistory(records: TripRecord[]): void {
  try {
    if (records.length === 0) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Storage blocked: the history just won't persist.
  }
}

/** "4.2 km", "850 m". */
export function formatKm(m: number): string {
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
}

/** "12 min", "1 h 5 min", "−3 min": a cost shows as plainly as a saving. */
export function formatMinutes(min: number): string {
  const sign = min < 0 ? "−" : "";
  const abs = Math.abs(Math.round(min));
  return abs >= 60 ? `${sign}${Math.floor(abs / 60)} h ${abs % 60} min` : `${sign}${abs} min`;
}
