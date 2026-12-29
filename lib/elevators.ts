// Which street elevator a bike leg should end at (owner, 2026-11-29: "make it end as close as
// possible to the elevator"; bikes are banned on S-Bahn escalators, docs/decisions.md §7). The
// data comes from OpenStreetMap (scripts/build-elevators.mjs): the elevators from the street, and
// the train platforms each one serves. The platform of a train is found by its track, else as the
// platform its stop lies on: Transitous puts a stop within a few metres of its platform. This file
// is the part without the data file, so the tests can give it their own. v0.5.2: with what DB FaSta
// says right now (lib/elevator-status.ts), a leg goes to an elevator that works, and a platform whose
// every elevator is out of service is taken as one with stairs only.

import type { Elevator, ElevatorOut, Itinerary, Leg, LegPlace, PlatformAccess, StationCheck } from "./contract";
import type { ElevatorStates } from "./elevator-status";
import { cumulativeDistances, distanceM, projectOnLine, type LonLat } from "./geo";

/** [lon, lat, level, ref, wheelchair, street, station]; null when unknown. */
export type ElevatorRow = [number, number, string | null, string | null, string | null, string | null, string | null];
/**
 * [mode (S, U or R), tracks ("3;5", "" when none is tagged), level, outline, the street elevators
 * serving it, how a bike gets there (E elevator, F step-free, N stairs only, ? unknown), the levels
 * reached from it by elevator]. The last two came with v0.5.0; a platform without them has an
 * elevator when one serves it.
 */
export type PlatformRow =
  | ["S" | "U" | "R", string, number | null, LonLat[][], number[]]
  | ["S" | "U" | "R", string, number | null, LonLat[][], number[], "E" | "F" | "N" | "?", number[]];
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
const ACCESS: Record<string, PlatformAccess> = { E: "elevator", F: "step-free", N: "stairs", "?": "unknown" };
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

/** Metres from a point to a platform outline (0 inside a closed one). */
export function shapeDistM(p: LonLat, lines: LonLat[][]): number {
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

/** Out of service now, by FaSta. */
export const isOut = (states: ElevatorStates | undefined, elevator: number) => states?.get(elevator)?.state === "INACTIVE";

/** An elevator this close to a platform's outline, at its level, stands on it (most are inside it). */
const ELEVATOR_ON_PLATFORM_M = 12;
/** Else this close, as scripts/build-elevators.mjs links an elevator to a platform. */
const SERVES_M = 40;

/**
 * The elevators that reach the platform itself: of those taking a bike there (row[4]), the ones on
 * it, else near it, else all of them. In a big station every street elevator is linked to every
 * platform through the hall (Ostkreuz: 12 to each); the ones on the platform are the ones it hangs on.
 */
export function platformElevators(data: ElevatorData, platform: number): number[] {
  const [, , level, outline, served] = data.platforms[platform];
  const levelOk = (e: number) => {
    const tag = data.elevators[e][2];
    return tag === null || level === null || tag.split(";").map(Number).includes(level);
  };
  const off = new Map(served.map((e) => [e, shapeDistM([data.elevators[e][0], data.elevators[e][1]], outline)]));
  for (const within of [ELEVATOR_ON_PLATFORM_M, SERVES_M]) {
    const on = served.filter((e) => off.get(e)! <= within && levelOk(e));
    if (on.length > 0) return on;
  }
  return served;
}

/**
 * The elevators to a platform when FaSta says every one on it is out of service now; null when one
 * works, FaSta doesn't know one (unknown is never taken as out), or the platform has none.
 */
export function platformOut(data: ElevatorData, platform: number | null, states?: ElevatorStates): ElevatorOut[] | null {
  if (!states || platform === null || data.platforms[platform][4].length === 0) return null;
  const on = platformElevators(data, platform);
  if (!on.every((e) => isOut(states, e))) return null;
  return on.map((e) => {
    const status = states.get(e)?.status;
    return { lat: data.elevators[e][1], lon: data.elevators[e][0], ...(status ? { status } : {}) };
  });
}

/**
 * The elevator for a bike leg meeting a train at `stop`: of those serving the train's platform,
 * the one nearest the leg's way (so the ride doesn't go round the station); without a platform,
 * the elevator nearest the leg's end at the station. Null when OpenStreetMap has none there.
 * One out of service now (FaSta) is chosen only when every one to the platform is, and says so.
 */
export function elevatorFor(
  data: ElevatorData,
  stop: LegPlace,
  transitMode: string,
  approach: LonLat[],
  states?: ElevatorStates,
): Elevator | null {
  if (!GROUP[transitMode]) return null;
  const platform = platformOf(data, stop, transitMode);
  const at: LonLat = [stop.lon, stop.lat];
  const along = cumulativeDistances(approach);
  const row = (e: number) => data.elevators[e];
  const offRide = (e: number) => (approach.length > 0 ? projectOnLine(approach, along, [row(e)[0], row(e)[1]]).offsetM : 0);
  const fromStop = (e: number) => distanceM([row(e)[0], row(e)[1]], at);
  let index: number | undefined;
  if (platform !== null && data.platforms[platform][4].length > 0) {
    // Of the elevators on the platform (BUG-080: before, every one linked to it through the station,
    // so at S Schöneweide one 160 m away in a building on Schnellerstraße, joined to the platform by
    // a straight line). Every one of them out of service: the nearest, said so. Else one that works.
    const served = platformElevators(data, platform);
    const working = served.filter((e) => !isOut(states, e));
    index = [...(working.length > 0 ? working : served)].sort((a, b) => offRide(a) - offRide(b) || fromStop(a) - fromStop(b))[0];
  } else {
    index = data.elevators
      .map((_, e) => ({ e, d: fromStop(e) }))
      .filter(({ d }) => d <= NEAREST_M)
      .sort((a, b) => a.d - b.d)[0]?.e;
  }
  if (index === undefined) return null;
  const chosen = row(index);
  // Not on the platform (none is in OpenStreetMap): the push from it to the stop would be a straight
  // line through whatever lies between, so the leg isn't drawn to it (lib/elevator-legs.ts).
  const at0: LonLat = [chosen[0], chosen[1]];
  const offPlatform = platform !== null ? shapeDistM(at0, data.platforms[platform][3]) > SERVES_M : distanceM(at0, at) > ON_PLATFORM_M;
  const out = isOut(states, index);
  const status = out ? states!.get(index)!.status : undefined;
  const tracks = platform !== null ? data.platforms[platform][1] : "";
  const track = stop.track ?? stop.scheduledTrack;
  const name = track && (!tracks || tracks.split(";").includes(track)) ? track : tracks.split(";").filter(Boolean).join("/");
  return {
    lat: chosen[1],
    lon: chosen[0],
    ...(platform !== null && name ? { platform: name } : {}),
    ...(chosen[5] ? { street: chosen[5] } : {}),
    ...(out ? { outOfService: true as const } : {}),
    ...(status ? { status } : {}),
    ...(offPlatform ? { offPlatform: true as const } : {}),
  };
}

/**
 * The route with the elevator on each bike leg that meets a train: ending there before the train,
 * starting there after it. Not between two trains (a change of trains stays as it is), nor at
 * trams, buses or stations without one in OpenStreetMap.
 */
export function withElevators(itinerary: Itinerary, data: ElevatorData, states?: ElevatorStates): Itinerary {
  let changed = false;
  const legs = itinerary.legs.map((leg, i) => {
    if (leg.mode !== "BIKE") return leg;
    const before = itinerary.legs[i - 1];
    const after = itinerary.legs[i + 1];
    if (before?.mode === "TRANSIT" && after?.mode === "TRANSIT") return leg;
    const train = after?.mode === "TRANSIT" ? after : before?.mode === "TRANSIT" ? before : null;
    if (!train || !hasElevators(train)) return leg;
    const stop = train === after ? train.from : train.to;
    const elevator = elevatorFor(data, stop, train.transitMode!, leg.geometry, states);
    if (!elevator) return leg;
    changed = true;
    return { ...leg, elevator };
  });
  return changed ? { ...itinerary, legs } : itinerary;
}

/** How a bike gets to a platform: by elevator, step-free, by stairs only, or unknown (not in our data). */
export function accessOf(data: ElevatorData, platform: number | null): PlatformAccess {
  if (platform === null) return "unknown";
  const row = data.platforms[platform];
  if (row.length > 5) return ACCESS[row[5]!] ?? "unknown";
  return row[4].length > 0 ? "elevator" : "unknown";
}

/** The worse of two platforms' ways in: stairs, then unknown, then by elevator or step-free. */
const WORSE: PlatformAccess[] = ["stairs", "unknown", "elevator", "step-free"];
const worse = (a: PlatformAccess, b: PlatformAccess) => (WORSE.indexOf(a) <= WORSE.indexOf(b) ? a : b);

/** The platform's track as a rider reads it: the train's own, else the platform's ("3/4"). */
function trackOf(data: ElevatorData, platform: number | null, stop: LegPlace): string | undefined {
  const own = stop.track ?? stop.scheduledTrack;
  if (own) return own;
  const tracks = platform !== null ? data.platforms[platform][1].split(";").filter(Boolean) : [];
  return tracks.length > 0 ? tracks.join("/") : undefined;
}

/**
 * Whether an elevator links two platforms of a station on different levels: one is at a level the
 * other reaches by elevator. A platform no elevator serves reaches only its own level: not a link.
 */
function linked(data: ElevatorData, a: number, b: number): boolean {
  const [ra, rb] = [data.platforms[a], data.platforms[b]];
  const reach = (row: PlatformRow) => (row.length > 6 && (row[6] as number[]).length > 1 ? (row[6] as number[]) : []);
  // Two platforms on one level are linked by the way between them (often stairs), not by an elevator.
  if (ra[2] === null || rb[2] === null || ra[2] === rb[2]) return false;
  return reach(ra).includes(rb[2]) || reach(rb).includes(ra[2]);
}

/**
 * The stations of a route where a bike needs a way to or from the platform (docs/decisions.md P6, T3):
 * boarding and getting off each S-Bahn, U-Bahn and regional train, and each change between two of
 * them in one station, counted once. A change needs both platforms reachable from the street, or an
 * elevator linking them; on the same platform (across it) nothing. Trams, buses and ferries are at
 * street level and not counted; neither are their stops at a change. With FaSta's states, a platform
 * whose every street elevator is out of service now counts as stairs only, with those elevators.
 */
export function stationChecks(itinerary: Itinerary, data: ElevatorData, states?: ElevatorStates): StationCheck[] {
  const checks: StationCheck[] = [];
  const legs = itinerary.legs;
  const check = (kind: StationCheck["kind"], stop: LegPlace, train: Leg): Found => {
    const index = platformOf(data, stop, train.transitMode!);
    const platform = trackOf(data, index, stop);
    const out = platformOut(data, index, states);
    return {
      kind,
      station: stop.name,
      lat: stop.lat,
      lon: stop.lon,
      ...(platform ? { platform } : {}),
      access: out ? "stairs" : accessOf(data, index),
      ...(out ? { outOfService: out } : {}),
      index,
    };
  };
  type Found = StationCheck & { index: number | null; leg?: Leg };
  const strip = ({ index: _index, leg: _leg, ...c }: Found): StationCheck => c;
  let pending: (Found & { leg: Leg }) | null = null;
  legs.forEach((leg, i) => {
    if (leg.mode !== "TRANSIT") return;
    const counted = hasElevators(leg);
    // A change in one station: the last train got off within its platforms' reach, only walking between.
    const between = pending ? legs.slice(legs.indexOf(pending.leg) + 1, i) : [];
    const change = pending && counted && between.every((l) => l.mode === "WALK") && distanceM([pending.lon, pending.lat], [leg.from.lon, leg.from.lat]) <= STATION_M;
    if (pending && change) {
      const on = check("transfer", leg.from, leg);
      const off = pending;
      let access: PlatformAccess;
      if (off.index !== null && off.index === on.index) access = "step-free";
      else if (!off.outOfService && !on.outOfService && off.index !== null && on.index !== null && linked(data, off.index, on.index)) access = "elevator";
      else access = worse(off.access, on.access);
      // The platform named is the one with stairs or unknown, the new train's otherwise.
      const decides = (access === "stairs" || access === "unknown") && on.access !== access ? off : on;
      checks.push({
        kind: "transfer",
        station: leg.from.name,
        lat: leg.from.lat,
        lon: leg.from.lon,
        ...(decides.platform ? { platform: decides.platform } : {}),
        access,
        ...(access === "stairs" && decides.outOfService ? { outOfService: decides.outOfService } : {}),
      });
    } else {
      if (pending) checks.push(strip(pending));
      if (counted) checks.push(strip(check("board", leg.from, leg)));
    }
    pending = counted ? { ...check("alight", leg.to, leg), leg } : null;
  });
  if (pending) checks.push(strip(pending));
  return checks;
}

/** The route with its station checks, when it has a train that needs one. */
export function withStationChecks(itinerary: Itinerary, data: ElevatorData, states?: ElevatorStates): Itinerary {
  const stations = stationChecks(itinerary, data, states);
  return stations.length > 0 ? { ...itinerary, stations } : itinerary;
}
