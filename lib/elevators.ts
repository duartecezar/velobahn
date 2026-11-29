// Which street elevator a bike leg should end at (owner, 2026-11-29: "make it end as close as
// possible to the elevator"; bikes are banned on S-Bahn escalators, docs/decisions.md §7). The
// data comes from OpenStreetMap (scripts/build-elevators.mjs): the elevators from the street, and
// the train platforms each one serves. The platform of a train is found by its track, else as the
// platform its stop lies on: Transitous puts a stop within a few metres of its platform. This file
// is the part without the data file, so the tests can give it their own.

import type { Elevator, Itinerary, Leg, LegPlace } from "./contract";
import { cumulativeDistances, distanceM, projectOnLine, type LonLat } from "./geo";

/** [lon, lat, level, ref, wheelchair, street, station]; null when unknown. */
export type ElevatorRow = [number, number, string | null, string | null, string | null, string | null, string | null];
/** [mode (S, U or R), tracks ("3;5", "" when none is tagged), level, outline, the elevators serving it]. */
export type PlatformRow = ["S" | "U" | "R", string, number | null, LonLat[][], number[]];
export interface ElevatorData {
  elevators: ElevatorRow[];
  platforms: PlatformRow[];
}

/** S-Bahn platforms are sometimes tagged as plain train platforms: S and regional go together. */
const GROUP: Record<string, "rail" | "subway"> = {
  SUBURBAN: "rail",
  METRO: "rail",
  REGIONAL_RAIL: "rail",
  REGIONAL_FAST_RAIL: "rail",
  RAIL: "rail",
  HIGHSPEED_RAIL: "rail",
  LONG_DISTANCE: "rail",
  NIGHT_RAIL: "rail",
  SUBWAY: "subway",
};
const groupOf = (mode: "S" | "U" | "R") => (mode === "U" ? "subway" : "rail");
/** Platforms of the station: this close to its stop. */
const STATION_M = 300;
/** A stop lies on its platform: this close, when the track doesn't say which. */
const ON_PLATFORM_M = 30;
/** Without a platform, the elevator nearest the leg's end, this close. */
const NEAREST_M = 200;

/** Whether a train of this mode has elevators to look for: not trams, buses or ferries (street level). */
export function hasElevators(leg: Leg): boolean {
  return leg.mode === "TRANSIT" && leg.transitMode !== undefined && GROUP[leg.transitMode] !== undefined;
}

function shapeDistM(p: LonLat, lines: LonLat[][]): number {
  let best = Infinity;
  for (const line of lines) {
    if (line.length >= 4 && line[0][0] === line.at(-1)![0] && line[0][1] === line.at(-1)![1] && inside(p, line)) return 0;
    best = Math.min(best, projectOnLine(line, cumulativeDistances(line), p).offsetM);
  }
  return best;
}

function inside(p: LonLat, ring: LonLat[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[j];
    if (y1 > p[1] !== y2 > p[1] && p[0] < ((x2 - x1) * (p[1] - y1)) / (y2 - y1) + x1) c = !c;
  }
  return c;
}

/** The platform a train stops at, by its track, else the one its stop lies on; null when unknown. */
export function platformOf(data: ElevatorData, stop: LegPlace, transitMode: string): number | null {
  const group = GROUP[transitMode];
  if (!group) return null;
  const at: LonLat = [stop.lon, stop.lat];
  const near = data.platforms
    .map((p, i) => ({ i, p, d: shapeDistM(at, p[3]) }))
    .filter(({ p, d }) => groupOf(p[0]) === group && d <= STATION_M)
    .sort((a, b) => a.d - b.d);
  const track = stop.track ?? stop.scheduledTrack;
  const byTrack = track ? near.find(({ p }) => p[1].split(";").includes(track)) : undefined;
  if (byTrack) return byTrack.i;
  return near[0] && near[0].d <= ON_PLATFORM_M ? near[0].i : null;
}

/**
 * The elevator for a bike leg meeting a train at `stop`: of those serving the train's platform,
 * the one nearest the leg's way (so the ride doesn't go round the station); without a platform,
 * the elevator nearest the leg's end at the station. Null when OpenStreetMap has none there.
 */
export function elevatorFor(data: ElevatorData, stop: LegPlace, transitMode: string, approach: LonLat[]): Elevator | null {
  if (!GROUP[transitMode]) return null;
  const platform = platformOf(data, stop, transitMode);
  const at: LonLat = [stop.lon, stop.lat];
  const along = cumulativeDistances(approach);
  const offRide = (row: ElevatorRow) => (approach.length > 0 ? projectOnLine(approach, along, [row[0], row[1]]).offsetM : 0);
  let chosen: ElevatorRow | undefined;
  if (platform !== null && data.platforms[platform][4].length > 0) {
    chosen = data.platforms[platform][4]
      .map((i) => data.elevators[i])
      .sort((a, b) => offRide(a) - offRide(b) || distanceM([a[0], a[1]], at) - distanceM([b[0], b[1]], at))[0];
  } else {
    chosen = data.elevators
      .map((row) => ({ row, d: distanceM([row[0], row[1]], at) }))
      .filter(({ d }) => d <= NEAREST_M)
      .sort((a, b) => a.d - b.d)[0]?.row;
  }
  if (!chosen) return null;
  const tracks = platform !== null ? data.platforms[platform][1] : "";
  const track = stop.track ?? stop.scheduledTrack;
  const name = track && (!tracks || tracks.split(";").includes(track)) ? track : tracks.split(";").filter(Boolean).join("/");
  return {
    lat: chosen[1],
    lon: chosen[0],
    ...(platform !== null && name ? { platform: name } : {}),
    ...(chosen[5] ? { street: chosen[5] } : {}),
  };
}

/**
 * The route with the elevator on each bike leg that meets a train: ending there before the train,
 * starting there after it. Not between two trains (a change of trains stays as it is), nor at
 * trams, buses or stations without one in OpenStreetMap.
 */
export function withElevators(itinerary: Itinerary, data: ElevatorData): Itinerary {
  let changed = false;
  const legs = itinerary.legs.map((leg, i) => {
    if (leg.mode !== "BIKE") return leg;
    const before = itinerary.legs[i - 1];
    const after = itinerary.legs[i + 1];
    if (before?.mode === "TRANSIT" && after?.mode === "TRANSIT") return leg;
    const train = after?.mode === "TRANSIT" ? after : before?.mode === "TRANSIT" ? before : null;
    if (!train || !hasElevators(train)) return leg;
    const stop = train === after ? train.from : train.to;
    const elevator = elevatorFor(data, stop, train.transitMode!, leg.geometry);
    if (!elevator) return leg;
    changed = true;
    return { ...leg, elevator };
  });
  return changed ? { ...itinerary, legs } : itinerary;
}
