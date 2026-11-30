// Whether each station elevator works right now, from DB FaSta (Station Facilities Status, by DB
// InfraGO, CC BY 4.0; docs/decisions.md §10, v0.5.2). FaSta knows the DB stations' elevators, so the
// S-Bahn and regional ones; the U-Bahn's are the BVG's and not in it. Each FaSta elevator is linked
// to one of our OpenStreetMap street elevators (lib/server/data/elevators.json) by distance, at
// runtime: the two sources put the same elevator a few metres apart, and the data file stays as
// scripts/build-elevators.mjs writes it. No network here (lib/fasta.ts asks FaSta).

import type { ElevatorData } from "./elevators";
import { distanceM, type LonLat } from "./geo";

/** Our elevators' area (scripts/build-elevators.mjs): FaSta is asked for it, and anything outside is left out. */
export const COVERAGE = { west: 12.95, south: 52.3, east: 13.85, north: 52.72 } as const;

/** A FaSta elevator this close to one of ours is the same elevator (tuned on Berlin's stations, v0.5.2). */
export const MATCH_M = 30;

export type FacilityState = "ACTIVE" | "INACTIVE" | "UNKNOWN";

/** One FaSta elevator, as we keep it. */
export interface Facility {
  equipment: number;
  state: FacilityState;
  lon: number;
  lat: number;
  /** What DB says about its state, when out of service. */
  status?: string;
  station?: number;
}

/** What FaSta says about one of our elevators. */
export interface ElevatorState {
  state: FacilityState;
  status?: string;
  equipment: number;
  distanceM: number;
}
/** By index in elevators.json; only the elevators FaSta knows. */
export type ElevatorStates = ReadonlyMap<number, ElevatorState>;

const inCoverage = (lon: number, lat: number) =>
  lon >= COVERAGE.west && lon <= COVERAGE.east && lat >= COVERAGE.south && lat <= COVERAGE.north;
const STATES = new Set<string>(["ACTIVE", "INACTIVE", "UNKNOWN"]);
/** DB's texts are short; anything longer is cut, never shown whole. */
const MAX_STATUS = 120;
/** DB's text for most elevators out of service says only that (production, 2026-11-30): nothing to add to "Out of service". */
const SAYS_NOTHING = new Set(["not available", "nicht verfügbar"]);

/** The elevators of a FaSta /facilities answer in our area; anything malformed is left out. */
export function parseFacilities(raw: unknown): Facility[] {
  if (!Array.isArray(raw)) return [];
  const out: Facility[] = [];
  for (const f of raw as Record<string, unknown>[]) {
    if (!f || f.type !== "ELEVATOR" || typeof f.state !== "string" || !STATES.has(f.state)) continue;
    const { equipmentnumber: equipment, geocoordX: lon, geocoordY: lat } = f;
    if (!Number.isSafeInteger(equipment) || typeof equipment !== "number" || typeof lon !== "number" || typeof lat !== "number") continue;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || !inCoverage(lon, lat)) continue;
    const explanation = typeof f.stateExplanation === "string" ? f.stateExplanation.trim().slice(0, MAX_STATUS) : "";
    out.push({
      equipment,
      state: f.state as FacilityState,
      lon,
      lat,
      ...(f.state === "INACTIVE" && explanation && !SAYS_NOTHING.has(explanation.toLowerCase()) ? { status: explanation } : {}),
      ...(typeof f.stationnumber === "number" ? { station: f.stationnumber } : {}),
    });
  }
  return out;
}

/**
 * Each FaSta elevator linked to our nearest street elevator within `radiusM`, one to one, the
 * closest pairs first: two elevators side by side (one per platform) each keep their own. FaSta
 * also lists the elevators inside a station (from a hall down to a platform); ours are those from
 * the street, so most of those find nothing, and one that does is closer to a street elevator
 * than that elevator's own FaSta entry only when FaSta places it badly.
 */
export function matchFacilities(data: ElevatorData, facilities: Facility[], radiusM = MATCH_M): Map<number, ElevatorState> {
  // Repeated equipment IDs are not independent elevators. Conflicting copies are unknown.
  const unique = new Map<number, Facility | null>();
  for (const f of facilities) {
    if (!unique.has(f.equipment)) unique.set(f.equipment, f);
    else {
      const previous = unique.get(f.equipment);
      if (!previous || previous.lon !== f.lon || previous.lat !== f.lat || previous.state !== f.state || previous.status !== f.status) unique.set(f.equipment, null);
    }
  }
  facilities = [...unique.values()].filter((f): f is Facility => f !== null);
  const pairs: { e: number; f: number; d: number }[] = [];
  // A degree of latitude is 111 km: a quick box first, then the distance.
  const box = radiusM / 111_000;
  const boxLon = box / Math.cos((52.5 * Math.PI) / 180);
  data.elevators.forEach((row, e) => {
    const at: LonLat = [row[0], row[1]];
    facilities.forEach((f, i) => {
      if (Math.abs(f.lat - at[1]) > box || Math.abs(f.lon - at[0]) > boxLon) return;
      const d = distanceM(at, [f.lon, f.lat]);
      if (d <= radiusM) pairs.push({ e, f: i, d });
    });
  });
  pairs.sort((a, b) => a.d - b.d || facilities[a.f].equipment - facilities[b.f].equipment || a.e - b.e);
  const states = new Map<number, ElevatorState>();
  const taken = new Set<number>();
  for (const { e, f, d } of pairs) {
    if (states.has(e) || taken.has(f)) continue;
    taken.add(f);
    const facility = facilities[f];
    states.set(e, {
      state: facility.state,
      equipment: facility.equipment,
      distanceM: Math.round(d * 10) / 10,
      ...(facility.status ? { status: facility.status } : {}),
    });
  }
  return states;
}

export interface MatchCounts {
  /** Our street elevators to platforms of this kind. */
  elevators: number;
  /** Of them, those linked to a FaSta elevator. */
  matched: number;
}

/**
 * How many of our elevators found their FaSta elevator, by the trains they take a bike to: S-Bahn,
 * U-Bahn (expected few: the BVG's, shared ones only) and regional. An elevator to two kinds counts in both.
 */
export function matchCounts(data: ElevatorData, states: ElevatorStates): Record<"S" | "U" | "R", MatchCounts> {
  const kinds = { S: new Set<number>(), U: new Set<number>(), R: new Set<number>() };
  for (const p of data.platforms) for (const e of p[4]) kinds[p[0]].add(e);
  const count = (set: Set<number>): MatchCounts => ({ elevators: set.size, matched: [...set].filter((e) => states.has(e)).length });
  return { S: count(kinds.S), U: count(kinds.U), R: count(kinds.R) };
}

/** Stations to look at when tuning the match: big ones, with many elevators close together. */
const LOOKED_AT = ["Ostkreuz", "Südkreuz", "Gesundbrunnen", "Alexanderplatz", "Hauptbahnhof", "Spandau"];
const RADII = [10, 20, 30, 40, 50];
const BUCKETS = [10, 20, 30, 50, 100];

/**
 * What the match gives on real data, for GET /api/elevator-status: counts by kind of train and by
 * radius, how far each FaSta elevator is from our nearest, the stations above one by one, and the
 * elevators out of service now. Public data only (FaSta is open data, CC BY 4.0).
 */
export function fastaReport(data: ElevatorData, facilities: Facility[], states: ElevatorStates) {
  const byRadius = Object.fromEntries(
    RADII.map((r) => {
      const counts = matchCounts(data, r === MATCH_M ? states : matchFacilities(data, facilities, r));
      return [`${r} m`, { S: counts.S.matched, R: counts.R.matched, U: counts.U.matched }];
    }),
  );
  const nearest = facilities.map((f) =>
    Math.min(...data.elevators.map((row) => distanceM([row[0], row[1]], [f.lon, f.lat]))),
  );
  const fromOurs = Object.fromEntries([
    ...BUCKETS.map((b, i) => [`${i === 0 ? 0 : BUCKETS[i - 1]}–${b} m`, nearest.filter((d) => d <= b && (i === 0 || d > BUCKETS[i - 1])).length]),
    [`over ${BUCKETS.at(-1)} m`, nearest.filter((d) => d > BUCKETS.at(-1)!).length],
  ]);
  const stations = Object.fromEntries(
    LOOKED_AT.map((name) => {
      const ours = data.elevators.map((row, e) => ({ row, e })).filter(({ row }) => row[6]?.includes(name));
      return [
        name,
        {
          ours: ours.length,
          matched: ours.filter(({ e }) => states.has(e)).length,
          metres: ours.map(({ e }) => states.get(e)?.distanceM ?? null),
        },
      ];
    }),
  );
  const out = [...states].filter(([, s]) => s.state === "INACTIVE");
  return {
    facilities: facilities.length,
    inactive: facilities.filter((f) => f.state === "INACTIVE").length,
    unknown: facilities.filter((f) => f.state === "UNKNOWN").length,
    matched: matchCounts(data, states),
    byRadius,
    fromOurs,
    stations,
    outOfService: out.map(([e, s]) => ({ station: data.elevators[e][6], lat: data.elevators[e][1], lon: data.elevators[e][0], status: s.status ?? null, metres: s.distanceM })),
  };
}
