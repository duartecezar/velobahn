// Trip history: where the rider went, when, how far by bike and by train, the time the bike
// saved, and the trace of the way taken. It shows where the owner has been, so it stays in
// this browser's localStorage only, like saved places (docs/decisions.md P10); nothing of it
// is sent anywhere.

import type { Itinerary, Leg } from "./contract";
import { isTime } from "./stable-json";
import { cumulativeDistances, distanceM, lineUpTo, simplify, type LonLat } from "./geo";
import { lineStyle } from "./line-colors";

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
/** Only the newest trips keep their trace; older ones keep their numbers. */
export const MAX_TRACKS = 100;
/** A finished trace: points closer than this to the simplified line go, and at most this many stay. */
const TRACK_TOLERANCE_M = 10;
export const TRACK_MAX_POINTS = 300;
/** While riding, the trace is simplified once it grows past this, to keep the trip's storage small. */
const LOG_TRACK_MAX_POINTS = 2000;
export const HISTORY_KEY = "bike-project:history:v1";

/** One train or bus leg ridden, whole or in part. */
export interface RiddenLine {
  /** The line and its departure, so a leg isn't counted twice. */
  key: string;
  line: string;
  /** Metres and minutes ridden, by the route. */
  m: number;
  min: number;
}

/** A piece of a trip's trace: by bike from the GPS, or by train along its planned line, in the line's colour. */
export type TrackPart = { kind: "bike"; points: LonLat[] } | { kind: "train"; line: string; color: string; points: LonLat[] };

/** While riding, a train piece remembers its leg, to cut it where the rider got off. */
type LogPart = TrackPart & { key?: string };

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
  /** The way taken so far; absent in a trip started before traces were kept. */
  track?: LogPart[];
  /** Milliseconds paused before the pause under way, if any; absent means none. */
  pausedMs?: number;
  /** When the pause under way began; absent while the trip runs. */
  pausedAt?: number;
  /** Resumed, and no fix has settled since: the next one tells how far trains went during the pause. */
  afterPause?: true;
  /** Metres of each train line (by RiddenLine.key) travelled while paused: never counted. */
  pausedTrainM?: Record<string, number>;
  /** The street addresses of the start and destination, for the CSV export (lib/address.ts); absent until known. */
  fromAddress?: string;
  toAddress?: string;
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
  /** The way taken, simplified; absent for older trips and beyond the newest MAX_TRACKS. */
  track?: TrackPart[];
  /** Marked by the rider as a work trip, for the CSV export (lib/trips-csv.ts); absent otherwise. */
  work?: true;
  /** When it was last marked or unmarked as a work trip, for sync (v0.6); absent before. */
  workAt?: number;
  /** Minutes the trip was paused, left out of its duration; absent means none. */
  pausedMin?: number;
  /** Street addresses for the CSV export: found at Start, or at an export for older trips; absent until known. */
  fromAddress?: string;
  toAddress?: string;
}

export function startLog(from: string, to: string, nowMs: number): TripLog {
  return { startedAt: nowMs, from, to, bikeM: 0, lines: [] };
}

function legLength(leg: Leg): number {
  return leg.distanceM ?? cumulativeDistances(leg.geometry).at(-1) ?? 0;
}

/** Time paused so far, the pause under way included. */
export function pausedSoFar(log: Pick<TripLog, "pausedMs" | "pausedAt">, nowMs: number): number {
  return (log.pausedMs ?? 0) + (log.pausedAt !== undefined ? Math.max(0, nowMs - log.pausedAt) : 0);
}

/** The trip paused: from now on nothing counts until it resumes. */
export function pauseLog(log: TripLog, nowMs: number): TripLog {
  return log.pausedAt !== undefined ? log : { ...log, pausedAt: nowMs, anchor: undefined };
}

/**
 * The trip resumed: the pause is added up, and the way moved while paused never counts as
 * riding (the next fix starts a new piece of the trace), nor by train: the first fix after it
 * marks what trains covered meanwhile (logFix, afterPause).
 */
export function resumeLog(log: TripLog, nowMs: number): TripLog {
  if (log.pausedAt === undefined) return log;
  const { pausedAt: _pausedAt, ...rest } = log;
  return { ...rest, pausedMs: pausedSoFar(log, nowMs), anchor: undefined, afterPause: true };
}

/**
 * After a pause, the train metres a fix adds over the last count before it were covered while
 * paused: kept apart, never counted. Settled by the first fix on a train, or the first one that
 * counts on a bike leg (an imprecise one there says nothing yet).
 */
function withoutPausedTrains(log: TripLog, next: TripLog, itinerary: Itinerary, fix: LogFix): TripLog {
  const pausedTrainM = { ...log.pausedTrainM };
  for (const line of next.lines) {
    const before = log.lines.find((l) => l.key === line.key)?.m ?? 0;
    if (line.m > before) pausedTrainM[line.key] = (pausedTrainM[line.key] ?? 0) + line.m - before;
  }
  const settled = itinerary.legs[fix.legIndex]?.mode === "TRANSIT" || next.anchor !== undefined;
  const { afterPause: _afterPause, ...rest } = next;
  return { ...(settled ? rest : next), ...(Object.keys(pausedTrainM).length > 0 ? { pausedTrainM } : {}) };
}

/** A train line's metres and minutes that count: those not travelled while paused. */
function countedLine(line: RiddenLine, log: Pick<TripLog, "pausedTrainM">): { m: number; min: number } {
  const m = Math.max(0, line.m - (log.pausedTrainM?.[line.key] ?? 0));
  return { m, min: line.m > 0 ? Math.round((line.min * m) / line.m) : 0 };
}

/** A finished trip's duration in minutes, without its pauses. */
export function movingMin(trip: Pick<TripRecord, "startedAt" | "endedAt" | "pausedMin">): number {
  return (Date.parse(trip.endedAt) - Date.parse(trip.startedAt)) / 60_000 - (trip.pausedMin ?? 0);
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
  const counted = countFix(log, itinerary, fix);
  if (counted === log) return log;
  const next = log.afterPause ? withoutPausedTrains(log, counted, itinerary, fix) : counted;
  // The trace follows what was counted: trains newly ridden along their line, then the fix if it counted as riding.
  let track = withTrains(log.track ?? [], itinerary, log.lines, next.lines);
  if (next.anchor && next.anchor !== log.anchor && next.anchor.at === fix.at) {
    const last = track[track.length - 1];
    const riding = next.bikeM > log.bikeM;
    if (riding && last?.kind === "bike") track = [...track.slice(0, -1), { ...last, points: [...last.points, fix.at] }];
    else if (riding && log.anchor) track = [...track, { kind: "bike", points: [log.anchor.at, fix.at] }];
    else track = [...track, { kind: "bike", points: [fix.at] }];
  }
  if (track.reduce((n, part) => n + (part.kind === "bike" ? part.points.length : 0), 0) > LOG_TRACK_MAX_POINTS) {
    track = track.map((part) => (part.kind === "bike" ? { ...part, points: simplify(part.points, TRACK_TOLERANCE_M) } : part));
  }
  return { ...next, track };
}

/** Train pieces for the lines first ridden with this fix, in the order of the trip. */
function withTrains(track: LogPart[], itinerary: Itinerary, before: RiddenLine[], after: RiddenLine[]): LogPart[] {
  const added = after.filter((l) => !before.some((b) => b.key === l.key));
  const parts = added.flatMap((l): LogPart[] => {
    const leg = itinerary.legs.find((x) => x.mode === "TRANSIT" && lineKey(x) === l.key);
    return leg
      ? [
          {
            kind: "train",
            key: l.key,
            line: l.line,
            color: lineStyle(leg).bg,
            points: leg.geometry,
          },
        ]
      : [];
  });
  return parts.length > 0 ? [...track, ...parts] : track;
}

function countFix(log: TripLog, itinerary: Itinerary, fix: LogFix): TripLog {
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
  return {
    ...log,
    lines,
    bikeM: byBike ? log.bikeM + moved : log.bikeM,
    anchor: { at: fix.at, ms: fix.ms },
  };
}

/**
 * The finished trip, or null if it isn't worth keeping: one started and ended by hand
 * without riding at least 300 m by bike or 1 km by train. An arrival always counts.
 */
export function finishLog(log: TripLog, nowMs: number, arrived: boolean, id: string): TripRecord | null {
  // Trains travelled while paused don't count (the trace still shows the way taken).
  const counted = log.lines.map((l) => ({ line: l.line, ...countedLine(l, log) }));
  const transitM = counted.reduce((sum, l) => sum + l.m, 0);
  if (!arrived && log.bikeM < MIN_BIKE_M && transitM < MIN_TRANSIT_M) return null;
  const paused = pausedSoFar(log, nowMs);
  const pausedMin = Math.round(paused / 60_000);
  const tookMin = (nowMs - log.startedAt - paused) / 60_000;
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
    transitMin: counted.reduce((sum, l) => sum + l.min, 0),
    lines: [...new Set(counted.filter((l) => l.m > 0).map((l) => l.line))],
    ...(savedMin !== undefined ? { savedMin } : {}),
    ...withTrack(finishTrack(log.track ?? [], log.lines)),
    ...(pausedMin > 0 ? { pausedMin } : {}),
    ...(log.fromAddress ? { fromAddress: log.fromAddress } : {}),
    ...(log.toAddress ? { toAddress: log.toAddress } : {}),
  };
}

const withTrack = (track: TrackPart[]) => (track.length > 0 ? { track } : {});
const round5 = ([lon, lat]: LonLat): LonLat => [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];

/**
 * The trace to keep: each train cut where the rider got off, pieces of a single point left
 * out, then simplified to TRACK_MAX_POINTS or two ends per piece, to about a metre.
 */
export function finishTrack(track: LogPart[], lines: RiddenLine[]): TrackPart[] {
  const parts = track
    .map((part): TrackPart => {
      if (part.kind === "bike") return { kind: "bike", points: part.points };
      const ridden = lines.find((l) => l.key === part.key)?.m ?? 0;
      return {
        kind: "train",
        line: part.line,
        color: part.color,
        points: lineUpTo(part.points, ridden),
      };
    })
    .filter((part) => part.points.length >= 2);
  // Each piece keeps its two ends, even when that alone exceeds the point budget.
  const maxPoints = Math.max(TRACK_MAX_POINTS, parts.length * 2);
  let tolerance = TRACK_TOLERANCE_M;
  let simple: TrackPart[];
  do {
    simple = parts.map((part) => ({
      ...part,
      points: simplify(part.points, tolerance),
    }));
    tolerance *= 1.5;
  } while (simple.reduce((n, part) => n + part.points.length, 0) > maxPoints);
  return simple.map((part) => ({ ...part, points: part.points.map(round5) }));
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

/** Newest first, at most MAX_RECORDS; only the newest MAX_TRACKS keep their trace. */
export function addRecord(records: TripRecord[], record: TripRecord): TripRecord[] {
  return kept([record, ...records.filter((r) => r.id !== record.id)]);
}

/** Trips ridden elsewhere (the app's old address) added to these; a trip already here, by its id, stays as it is. */
export function mergeHistory(here: TripRecord[], other: TripRecord[]): { records: TripRecord[]; added: number; same: number } {
  const ids = new Set(here.map((r) => r.id));
  const fresh = other.filter((r) => !ids.has(r.id) && ids.add(r.id));
  return { records: fresh.length > 0 ? kept([...here, ...fresh]) : here, added: fresh.length, same: other.length - fresh.length };
}

/** Newest first, at most MAX_RECORDS, only the newest MAX_TRACKS with their trace. Sorts `records` itself. */
export function kept(records: TripRecord[]): TripRecord[] {
  return records
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, MAX_RECORDS)
    .map((r, i) => (i < MAX_TRACKS || !r.track ? r : withoutTrack(r)));
}

function withoutTrack({ track: _track, ...rest }: TripRecord): TripRecord {
  return rest;
}

function parseRecord(v: unknown): TripRecord | null {
  const r = v as Partial<TripRecord> | null;
  const num = (x: unknown) => typeof x === "number" && Number.isFinite(x);
  if (
    !r ||
    typeof r.id !== "string" ||
    typeof r.from !== "string" ||
    typeof r.to !== "string" ||
    typeof r.startedAt !== "string" ||
    typeof r.endedAt !== "string" ||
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
    ...withTrack(parseTrack(r.track)),
    ...(r.work === true ? { work: true as const } : {}),
    ...(isTime(r.workAt) ? { workAt: r.workAt } : {}),
    ...(num(r.pausedMin) && r.pausedMin! > 0 ? { pausedMin: r.pausedMin } : {}),
    ...(isAddress(r.fromAddress) ? { fromAddress: r.fromAddress } : {}),
    ...(isAddress(r.toAddress) ? { toAddress: r.toAddress } : {}),
  };
}

const isAddress = (a: unknown): a is string => typeof a === "string" && a.length > 0 && a.length <= 200;

const isPoint = (p: unknown): p is LonLat =>
  Array.isArray(p) &&
  p.length === 2 &&
  typeof p[0] === "number" &&
  typeof p[1] === "number" &&
  Math.abs(p[0]) <= 180 &&
  Math.abs(p[1]) <= 90;

/** A damaged piece of a trace is dropped; the rest stays. */
function parseTrack(v: unknown): TrackPart[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((part): TrackPart[] => {
    const p = part as Partial<{
      kind: unknown;
      line: unknown;
      color: unknown;
      points: unknown;
    }> | null;
    const points = Array.isArray(p?.points) ? p.points.filter(isPoint) : [];
    if (points.length < 2) return [];
    if (p?.kind === "bike") return [{ kind: "bike", points }];
    if (p?.kind !== "train") return [];
    const color = typeof p.color === "string" && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : "#6b7280";
    return [
      {
        kind: "train",
        line: typeof p.line === "string" ? p.line : "Train",
        color,
        points,
      },
    ];
  });
}

/** Damaged entries are dropped one at a time. */
export function parseHistory(v: unknown): TripRecord[] {
  return (Array.isArray(v) ? v : []).map(parseRecord).filter((r) => r !== null);
}

/** The history with one trip marked as a work trip, or not. */
export function markWork(records: TripRecord[], id: string, work: boolean, atMs = Date.now()): TripRecord[] {
  return markWorkAll(records, new Set([id]), work, atMs);
}

/** The history with these trips marked as work trips, or not (Export CSV's list). */
export function markWorkAll(records: TripRecord[], ids: ReadonlySet<string>, work: boolean, atMs = Date.now()): TripRecord[] {
  return records.map((r) => {
    if (!ids.has(r.id) || (r.work === true) === work) return r;
    const { work: _old, ...rest } = r;
    // When, so that sync knows which phone marked it last (v0.6).
    return work ? { ...rest, work: true, workAt: atMs } : { ...rest, workAt: atMs };
  });
}

/** The history with street addresses found for some trips, kept so they are looked up only once. */
export function withAddresses(records: TripRecord[], found: ReadonlyMap<string, Pick<TripRecord, "fromAddress" | "toAddress">>): TripRecord[] {
  return records.map((r) => {
    const addresses = found.get(r.id);
    return addresses ? { ...r, ...addresses } : r;
  });
}

export function loadHistory(): TripRecord[] {
  try {
    return parseHistory(JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

/**
 * Writes the history. When the browser's storage is full, the oldest traces go first, one at
 * a time, until it fits: the trips and their numbers stay. Answers what was written, or the
 * records as they were if nothing could be (storage blocked).
 */
export function storeHistory(records: TripRecord[], storage?: Pick<Storage, "setItem" | "removeItem">): TripRecord[] {
  let kept = records;
  for (;;) {
    try {
      const store = storage ?? localStorage;
      if (kept.length === 0) store.removeItem(HISTORY_KEY);
      else store.setItem(HISTORY_KEY, JSON.stringify(kept));
      return kept;
    } catch {
      const oldest = kept.findLastIndex((r) => r.track);
      // Nothing left to give up, or storage blocked: the history just won't persist.
      if (oldest === -1) return records;
      kept = kept.map((r, i) => (i === oldest ? withoutTrack(r) : r));
    }
  }
}

/** "4.2 km", "850 m". */
export function formatKm(m: number): string {
  // Tenths rounded half up, as in the CSV export (2050 m is 2.1 km; toFixed alone gives 2.0).
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(Math.round(m / 100) / 10).toFixed(1)} km`;
}

/** "12 min", "1 h 5 min", "−3 min": a cost shows as plainly as a saving. */
export function formatMinutes(min: number): string {
  const sign = min < 0 ? "−" : "";
  const abs = Math.abs(Math.round(min));
  return abs >= 60 ? `${sign}${Math.floor(abs / 60)} h ${abs % 60} min` : `${sign}${abs} min`;
}
