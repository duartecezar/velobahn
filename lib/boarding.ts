// Where along the train to board (owner, 2026-11-30: "which platform to wait at, and how far along
// the train to stand, based on the elevator"; v0.5.4): the part of the train that stops by the
// elevator the route takes at the station where the rider gets off. From the OpenStreetMap platform
// outline in elevators.json and the train's own line, so no other data: the platform's long axis,
// the elevator's place along it (0 at one end, 1 at the other), and the axis turned so that 1 is the
// end the train arrives towards, its front. Thirds: the back, the middle, the front. Short S-Bahn and
// U-Bahn trains stop at the front end of the platform, so the third still names the right part. Not
// for regional trains: they stop at different places along platforms two or three times as long
// (Südkreuz 400 m, Hauptbahnhof 430 m), so a third of the platform says nothing about the train.
// Anything unclear (no outline, a platform not clearly longer than wide, a train not running along
// it, an elevator off it) gives nothing: never a guess.

import type { BoardAt, Itinerary, Leg } from "./contract";
import { hasElevators, isOut, platformElevators, platformOf, shapeDistM, type ElevatorData } from "./elevators";
import type { ElevatorStates } from "./elevator-status";
import { distanceM, type LonLat } from "./geo";

/** A platform shorter than this, or less than this many times as long as wide, has no clear axis. */
const MIN_LENGTH_M = 60;
/** S-Bahn platforms are about 150–210 m, U-Bahn 80–120 m; a longer one is a regional platform. */
const MAX_LENGTH_M = 230;
/** The trains that stop at the front end of the platform. */
const FRONT_STOPPING = new Set(["SUBURBAN", "SUBWAY"]);
const MIN_ELONGATION = 4;
/** The train's direction is taken over its last this many metres, and must run along the platform. */
const APPROACH_M = 120;
const MIN_ALIGNMENT = 0.8;
/**
 * An elevator further than this from the platform (its outline) is not on it. Closer, beyond an end
 * (on the bridge or ramp the platform ends at), it counts as at that end.
 */
const OFF_PLATFORM_M = 40;
const BACK_UNTIL = 1 / 3;
const FRONT_FROM = 2 / 3;
/** A street elevator this close to the platform's outline stands on it (lib/elevators.ts, platformElevators). */
const ON_PLATFORM_M = 12;

/** Metres east and north of `origin`. */
function local(origin: LonLat, p: LonLat): [number, number] {
  return [(p[0] - origin[0]) * 111_320 * Math.cos((origin[1] * Math.PI) / 180), (p[1] - origin[1]) * 110_540];
}

export interface Axis {
  origin: LonLat;
  /** Unit vector along the platform, east/north metres. */
  dir: [number, number];
  /** Where the platform starts and ends along `dir`, in metres from `origin`. */
  from: number;
  to: number;
  lengthM: number;
  widthM: number;
}

/**
 * The platform's long axis: the main direction of its outline (points every 2 m along its lines,
 * so long edges count for their length), with its extent; null when it isn't clearly long and thin.
 */
export function platformAxis(outline: LonLat[][]): Axis | null {
  const all = outline.flat();
  if (all.length < 2) return null;
  const origin: LonLat = [all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length];
  const points: [number, number][] = [];
  for (const line of outline) {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [local(origin, line[i - 1]), local(origin, line[i])];
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
      for (let k = 0; k < steps; k++) points.push([a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps]);
    }
    if (line.length === 1) points.push(local(origin, line[0]));
    else points.push(local(origin, line.at(-1)!));
  }
  const n = points.length;
  const [mx, my] = [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
  let [sxx, syy, sxy] = [0, 0, 0];
  for (const [x, y] of points) {
    sxx += (x - mx) ** 2;
    syy += (y - my) ** 2;
    sxy += (x - mx) * (y - my);
  }
  const angle = Math.atan2(2 * sxy, sxx - syy) / 2;
  const dir: [number, number] = [Math.cos(angle), Math.sin(angle)];
  const along = points.map(([x, y]) => x * dir[0] + y * dir[1]);
  const across = points.map(([x, y]) => -x * dir[1] + y * dir[0]);
  const from = Math.min(...along);
  const to = Math.max(...along);
  const lengthM = to - from;
  const widthM = Math.max(...across) - Math.min(...across);
  if (lengthM < MIN_LENGTH_M || lengthM < MIN_ELONGATION * Math.max(widthM, 1)) return null;
  return { origin, dir, from, to, lengthM, widthM };
}

/** The direction a train arrives in, over the last metres of its line (east/north unit vector); null when unknown. */
export function arrivalDirection(geometry: LonLat[]): [number, number] | null {
  if (geometry.length < 2) return null;
  const end = geometry.at(-1)!;
  let start = geometry[0];
  let walked = 0;
  for (let i = geometry.length - 1; i > 0; i--) {
    const a = geometry[i - 1];
    const b = geometry[i];
    const length = distanceM(a, b);
    if (walked + length >= APPROACH_M) {
      const fraction = (APPROACH_M - walked) / length;
      start = [b[0] + (a[0] - b[0]) * fraction, b[1] + (a[1] - b[1]) * fraction];
      break;
    }
    walked += length;
    start = a;
  }
  const [x, y] = local(end, start);
  const length = Math.hypot(x, y);
  return length < 20 ? null : [-x / length, -y / length];
}

export interface Placed {
  at: BoardAt;
  /** 0 at the back end of the platform, 1 at its front end (where the train arrives towards). */
  fraction: number;
}

/**
 * Where an elevator is along a platform, for a train arriving along `heading`; null when that isn't
 * clear. `offM`: how far the elevator is from the platform's outline.
 */
export function placeOnPlatform(axis: Axis, heading: [number, number], elevator: LonLat, offM: number): Placed | null {
  const alignment = heading[0] * axis.dir[0] + heading[1] * axis.dir[1];
  if (Math.abs(alignment) < MIN_ALIGNMENT || offM > OFF_PLATFORM_M) return null;
  const [x, y] = local(axis.origin, elevator);
  let fraction = (x * axis.dir[0] + y * axis.dir[1] - axis.from) / axis.lengthM;
  // The axis turned so the train runs towards 1.
  if (alignment < 0) fraction = 1 - fraction;
  fraction = Math.min(1, Math.max(0, fraction));
  return { at: fraction < BACK_UNTIL ? "back" : fraction > FRONT_FROM ? "front" : "middle", fraction: Math.round(fraction * 100) / 100 };
}

/** The part of the train to board, so as to get off by `elevator` on `platform`; null when unclear. */
export function boardAtFor(data: ElevatorData, platform: number, leg: Leg, elevator: LonLat): Placed | null {
  if (!FRONT_STOPPING.has(leg.transitMode ?? "")) return null;
  const axis = platformAxis(data.platforms[platform][3]);
  if (axis && axis.lengthM > MAX_LENGTH_M) return null;
  const heading = arrivalDirection(leg.geometry);
  return axis && heading ? placeOnPlatform(axis, heading, elevator, shapeDistM(elevator, data.platforms[platform][3])) : null;
}

const at = (data: ElevatorData, e: number): LonLat => [data.elevators[e][0], data.elevators[e][1]];

/**
 * The elevators on the platform that work (FaSta): those a rider getting off takes, whichever way on.
 * They give an answer only when they agree, so a rider never stands at the wrong end.
 */
function agreed(data: ElevatorData, platform: number, leg: Leg, states?: ElevatorStates): Placed | null {
  const own = platformElevators(data, platform).filter((e) => !isOut(states, e));
  const placed = own.map((e) => boardAtFor(data, platform, leg, at(data, e)));
  if (placed.length === 0 || placed.some((p) => p === null || p.at !== placed[0]!.at)) return null;
  return placed[0];
}

/**
 * Each S-Bahn, U-Bahn and regional train of the route with where to board it, by the platform
 * where the rider gets off:
 * - followed by a ride from the station: the elevator that ride starts at (Leg.elevator, which
 *   lib/elevators.ts already chose working), when it stands on the platform; one off it (from the
 *   hall, in big stations) gives the platform's own elevators, when they agree;
 * - a change of trains to another platform: the platform's own elevators, when they agree;
 * - the same platform, a walk, unknown platforms: nothing.
 */
export function withBoardingPositions(itinerary: Itinerary, data: ElevatorData, states?: ElevatorStates): Itinerary {
  let changed = false;
  const legs = itinerary.legs.map((leg, i) => {
    if (!hasElevators(leg)) return leg;
    const platform = platformOf(data, leg.to, leg.transitMode!);
    if (platform === null) return leg;
    const after = itinerary.legs.slice(i + 1);
    const ride = after[0]?.mode === "BIKE" ? after[0] : null;
    const nextTrain = after.find((l) => l.mode !== "WALK");
    let placed: Placed | null = null;
    if (ride?.elevator) {
      const elevator: LonLat = [ride.elevator.lon, ride.elevator.lat];
      const index = data.elevators.findIndex((row) => row[0] === elevator[0] && row[1] === elevator[1]);
      const onPlatform = index >= 0 && !isOut(states, index) && !ride.elevator.outOfService && platformElevators(data, platform).includes(index) && shapeDistM(elevator, data.platforms[platform][3]) <= ON_PLATFORM_M;
      placed = onPlatform ? boardAtFor(data, platform, leg, elevator) : agreed(data, platform, leg, states);
    } else if (nextTrain?.mode === "TRANSIT" && hasElevators(nextTrain) && distanceM([leg.to.lon, leg.to.lat], [nextTrain.from.lon, nextTrain.from.lat]) <= 300) {
      const next = platformOf(data, nextTrain.from, nextTrain.transitMode!);
      if (next !== null && next !== platform) placed = agreed(data, platform, leg, states);
    }
    if (!placed) return leg;
    changed = true;
    return { ...leg, boardAt: placed.at };
  });
  return changed ? { ...itinerary, legs } : itinerary;
}
