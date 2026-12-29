// A bike leg to a station ends at the street elevator to the train's platform, and one leaving a
// station starts at the elevator from the platform got off at (owner, 2026-11-29). Our server tells
// which elevator (lib/elevators.ts); this file moves the leg's line there, cheapest first: when
// the elevator lies on the leg's own line, or beside it, the line is cut or extended, with no call;
// otherwise only the piece from the line to the elevator is asked of BRouter, when a route card is
// opened and at Start (Planner). The push along the platform between the elevator and the stop
// stays on the leg, so trip mode follows the rider all the way. On any trouble the leg stays as it was.

import type { BikeRoute, Itinerary, Leg, Step } from "./contract";
import { CYCLING_MPS } from "./fewer-cobbles";
import { cumulativeDistances, distanceM, lineUpTo, projectOnLine, type LonLat } from "./geo";

/** An elevator this close to the leg's line is reached along it: no new route. */
export const NEAR_LINE_M = 25;
/** The elevator this close to the stop: the platform walk between them is left out. */
const SAME_PLACE_M = 25;
/** BRouter's route must end this close to the elevator, or it didn't reach it. */
const REACHED_M = 30;
/** A ride through streets is about this much longer than the straight line (lib/profiles.ts' RIDE_DETOUR). */
const DETOUR = 1.3;
/**
 * The ride to the elevator (the push along the platform left out) may be at most this much longer
 * than Transitous' own leg to the stop (BUG-079): a platform's length, the elevator at its far end.
 */
export const JOIN_EXTRA_M = 250;
/** BRouter's piece may be at most this many times its straight line, plus JOIN_SLACK_M: else it went round (BUG-079). */
const PIECE_DETOUR = 2;
const JOIN_SLACK_M = 60;
/** No straight push longer than this from an elevator off the platform to the stop (BUG-080). */
export const STRAIGHT_MAX_M = 30;

const iso = (ms: number) => new Date(ms).toISOString();
const at = (p: { lat: number; lon: number }): LonLat => [p.lon, p.lat];

/** Whether the leg ends at its elevator (the train comes after it), else starts there. */
export function endsAtElevator(itinerary: Itinerary, legIndex: number): boolean {
  return itinerary.legs[legIndex + 1]?.mode === "TRANSIT";
}

/** What moving the leg to its elevator takes: `near` (cut or extend its line) or a BRouter `route` between two points; null when nothing. */
export type ElevatorWork = { kind: "near"; cutM: number } | { kind: "route"; cutM: number; from: LonLat; to: LonLat };

/**
 * How to reach the elevator from the leg's line: where the line is left (`cutM` along it from the
 * start, in the direction ridden), and whether BRouter is needed for the rest. An elevator beside
 * the line is reached along it. Otherwise the piece joins the line where the whole ride looks
 * shortest (the piece's straight line times DETOUR, plus the line on from there), not where the
 * line passes nearest: a line leaving round the far side of the station passes nearest at the
 * platform, and the rider would ride back to it (owner, 2026-12-04).
 */
export function elevatorWork(leg: Leg, ends: boolean): ElevatorWork | null {
  if (leg.mode !== "BIKE" || !leg.elevator || leg.viaElevator || leg.geometry.length < 2) return null;
  // An elevator off the platform: the push from it to the stop would cross the station in a straight line.
  const stop = ends ? at(leg.to) : at(leg.from);
  if (leg.elevator.offPlatform && distanceM(at(leg.elevator), stop) > STRAIGHT_MAX_M) return null;
  const line = leg.geometry;
  const along = cumulativeDistances(line);
  const total = along.at(-1) ?? 0;
  const elevator = at(leg.elevator);
  const nearest = projectOnLine(line, along, elevator);
  if (nearest.offsetM <= NEAR_LINE_M) return { kind: "near", cutM: nearest.alongM };
  // The line ridden besides the piece: before the join when the leg ends at the elevator, after it when it starts there.
  const cost = (alongM: number, point: LonLat) => distanceM(point, elevator) * DETOUR + (ends ? alongM : total - alongM);
  let best = { alongM: nearest.alongM, point: nearest.point };
  line.forEach((point, i) => {
    if (cost(along[i], point) < cost(best.alongM, best.point)) best = { alongM: along[i], point };
  });
  const { alongM, point } = best;
  return ends ? { kind: "route", cutM: alongM, from: point, to: elevator } : { kind: "route", cutM: alongM, from: elevator, to: point };
}

/** The line from `m` metres on. */
function lineFrom(line: LonLat[], m: number): LonLat[] {
  const total = cumulativeDistances(line).at(-1) ?? 0;
  return lineUpTo([...line].reverse(), Math.max(0, total - m)).reverse();
}

const same = (a: LonLat, b: LonLat) => distanceM(a, b) < 1;
function join(...parts: LonLat[][]): LonLat[] {
  const out: LonLat[] = [];
  for (const p of parts.flat()) if (!out.length || !same(out[out.length - 1], p)) out.push(p);
  return out;
}

/** Each step's distance to the next one along the line, the last one's to the end. */
function measured(line: LonLat[], steps: Step[]): Step[] {
  const along = cumulativeDistances(line);
  const total = along.at(-1) ?? 0;
  const where = steps.map((s) => projectOnLine(line, along, s.at).alongM);
  return steps.map((s, i) => ({ ...s, distanceM: Math.round(Math.max(0, (where[i + 1] ?? total) - where[i])) }));
}

/**
 * The leg with its line moved to the elevator: cut where it passes it, or the BRouter piece added
 * from there, then the elevator and the push along the platform to the stop (none when they are
 * next to each other). A step at the elevator, for trip mode's "Elevator ahead". Metres and
 * minutes change by the difference, at the rider's speed (`mps`, lib/settings.ts). Null when
 * BRouter's route doesn't reach the elevator.
 */
export function legViaElevator(leg: Leg, ends: boolean, work: ElevatorWork, route: BikeRoute | null, mps = CYCLING_MPS): Leg | null {
  if (!leg.elevator) return null;
  const elevator = at(leg.elevator);
  const stop = ends ? at(leg.to) : at(leg.from);
  const piece = work.kind === "route" ? route?.geometry : [];
  if (!piece) return null;
  if (work.kind === "route" && (piece.length < 2 || distanceM(ends ? piece[piece.length - 1] : piece[0], elevator) > REACHED_M)) return null;
  // A piece going round the station (BUG-079: by Storkower Straße to S Greifswalder Str.) isn't taken.
  const pieceM = cumulativeDistances(piece).at(-1) ?? 0;
  if (work.kind === "route" && pieceM > distanceM(work.from, work.to) * PIECE_DETOUR + JOIN_SLACK_M) return null;
  const platform = distanceM(elevator, stop) > SAME_PLACE_M ? [stop] : [];
  const old = leg.geometry;
  const oldAlong = cumulativeDistances(old);
  const geometry = ends
    ? join(lineUpTo(old, work.cutM), piece, [elevator], platform)
    : join(platform, [elevator], piece, lineFrom(old, work.cutM));

  const stepAt = (s: Step) => projectOnLine(old, oldAlong, s.at).alongM;
  const own = (leg.steps ?? []).filter((s) => s.direction !== "DEPART" && (ends ? stepAt(s) < work.cutM : stepAt(s) > work.cutM));
  const routed = (route?.steps ?? []).filter((s) => s.direction !== "DEPART");
  const lift: Step = { direction: "ELEVATOR", streetName: leg.elevator.street ?? "", distanceM: 0, at: elevator };
  const depart: Step = { direction: "DEPART", streetName: "", distanceM: 0, at: geometry[0], unnamed: true };
  const steps = ends ? [depart, ...own, ...routed, lift] : [depart, lift, ...routed, ...own];

  const oldM = oldAlong.at(-1) ?? 0;
  const newM = cumulativeDistances(geometry).at(-1) ?? 0;
  // Never much longer than the leg Transitous gave: the elevator isn't worth a detour (BUG-079).
  const pushM = platform.length > 0 ? distanceM(elevator, stop) : 0;
  if (newM - pushM > oldM + JOIN_EXTRA_M) return null;
  const { elevationUpM: _up, elevationDownM: _down, ...rest } = leg;
  return {
    ...(work.kind === "near" ? leg : rest),
    geometry,
    steps: measured(geometry, steps),
    distanceM: Math.round((leg.distanceM ?? oldM) + newM - oldM),
    durationSec: Math.max(0, Math.round(leg.durationSec + (newM - oldM) / mps)),
    viaElevator: true,
  };
}

/**
 * The route with the leg replaced, or null when the train would be missed. Before a train the leg
 * still ends when it did, so the rider leaves earlier: not before `earliestMs` nor before the leg
 * before ends (the rule of lib/fewer-cobbles.ts). After a train it ends later, and what follows
 * moves with it.
 */
export function withElevatorLeg(itinerary: Itinerary, legIndex: number, moved: Leg, earliestMs: number): Itinerary | null {
  const leg = itinerary.legs[legIndex];
  const ends = endsAtElevator(itinerary, legIndex);
  let legs: Leg[];
  if (ends) {
    const endMs = Date.parse(leg.endTime);
    const startMs = endMs - moved.durationSec * 1000;
    const previous = itinerary.legs[legIndex - 1];
    const notBefore = previous ? Math.max(earliestMs, Date.parse(previous.endTime)) : earliestMs;
    if (startMs < notBefore && moved.durationSec > leg.durationSec) return null;
    legs = itinerary.legs.map((l, i) => (i === legIndex ? { ...moved, startTime: iso(startMs), endTime: leg.endTime } : l));
  } else {
    const shiftMs = (moved.durationSec - leg.durationSec) * 1000;
    const shift = (l: Leg): Leg => ({ ...l, startTime: iso(Date.parse(l.startTime) + shiftMs), endTime: iso(Date.parse(l.endTime) + shiftMs) });
    legs = itinerary.legs.map((l, i) =>
      i < legIndex ? l : i === legIndex ? { ...moved, startTime: leg.startTime, endTime: iso(Date.parse(leg.startTime) + moved.durationSec * 1000) } : shift(l),
    );
  }
  const startTime = legs[0].startTime;
  const endTime = legs[legs.length - 1].endTime;
  return { ...itinerary, legs, startTime, endTime, durationSec: Math.round((Date.parse(endTime) - Date.parse(startTime)) / 1000) };
}

/** The bike legs of a route that have an elevator not yet reached, by index. */
export function elevatorLegs(itinerary: Itinerary): number[] {
  return itinerary.legs.flatMap((leg, i) => (leg.mode === "BIKE" && leg.elevator && !leg.viaElevator ? [i] : []));
}

/**
 * The route with each bike leg moved to its elevator where that works: `ask` gets BRouter's piece
 * (null on any trouble). A leg that can't be moved, or would miss its train, stays as it was, its
 * elevator still shown.
 */
export async function viaElevators(
  itinerary: Itinerary,
  earliestMs: number,
  ask: (from: LonLat, to: LonLat) => Promise<BikeRoute | null>,
  mps = CYCLING_MPS,
): Promise<Itinerary> {
  let out = itinerary;
  for (const i of elevatorLegs(itinerary)) {
    const leg = out.legs[i];
    const ends = endsAtElevator(out, i);
    const work = elevatorWork(leg, ends);
    if (!work) continue;
    const route = work.kind === "route" ? await ask(work.from, work.to).catch(() => null) : null;
    const moved = legViaElevator(leg, ends, work, route, mps);
    out = (moved && withElevatorLeg(out, i, moved, earliestMs)) ?? out;
  }
  return out;
}

/** "Elevator to Platform 2 · Musterstraße": only the parts known. `ends`: the leg ends at the elevator (the train comes after). */
export function elevatorText(leg: Leg, ends: boolean): string | null {
  const elevator = leg.elevator;
  if (!elevator) return null;
  const platform = elevator.platform ? `Platform ${elevator.platform}` : "the platform";
  return [`Elevator ${ends ? "to" : "from"} ${platform}`, elevator.street].filter(Boolean).join(" · ");
}
