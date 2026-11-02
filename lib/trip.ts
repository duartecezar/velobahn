// Follow the rider along an itinerary using the phone's GPS position.
// Everything here runs on the device; positions are never sent anywhere.

import type { Itinerary, Leg, Step } from "./contract";
import { cumulativeDistances, nearestIndex, projectOnLine, type LonLat } from "./geo";

/** Within this distance of the current leg we don't look at other legs (avoids jumping to a train line next to the bike path). */
const STAY_ON_LEG_M = 30;
/** Further than this from the route counts as off route. */
export const OFF_ROUTE_M = 60;
/** A manoeuvre this close is announced as "now" instead of "in N m". */
export const STEP_NOW_M = 15;
/** This close to the train line at the boarding station counts as being at the station. */
const AT_STATION_M = 40;
/** Only the first part of a transit leg is the station; further along the rider is on the train. */
export const STATION_LENGTH_M = 400;
/** Faster than this (about 30 km/h) near a train line, the rider is on the train, not on the bike. */
const ON_TRAIN_MPS = 8.5;
/** Closer than this to the route, the position is drawn on the route line instead of where GPS puts it. */
export const SNAP_M = 25;

interface TrackLeg {
  leg: Leg;
  cumulative: number[];
  lengthM: number;
  /** Distance from the leg start to each step's manoeuvre. */
  stepAlongM: number[];
}

export interface Track {
  legs: TrackLeg[];
}

export function buildTrack(itinerary: Itinerary): Track {
  return {
    legs: itinerary.legs.map((leg) => {
      const cumulative = cumulativeDistances(leg.geometry);
      return {
        leg,
        cumulative,
        lengthM: cumulative[cumulative.length - 1] ?? 0,
        stepAlongM: (leg.steps ?? []).map((s) => cumulative[nearestIndex(leg.geometry, s.at)] ?? 0),
      };
    }),
  };
}

export interface Progress {
  legIndex: number;
  /** Distance travelled along the current leg. */
  alongM: number;
  remainingLegM: number;
  /** Distance between the rider and the route. */
  offRouteM: number;
  /** The closest point on the route. */
  point: LonLat;
  /** The next manoeuvre on a BIKE/WALK leg, if any is left. */
  nextStep?: Step;
  distanceToNextStepM?: number;
}

/**
 * Where the rider is on the route. Progress only moves forward: legs before
 * `fromLegIndex` are ignored, so a bike path that runs back along an earlier
 * leg doesn't send the rider backwards.
 */
export function locate(track: Track, position: LonLat, fromLegIndex: number, speedMps?: number | null): Progress {
  const project = (i: number) => {
    const t = track.legs[i];
    return { i, ...projectOnLine(t.leg.geometry, t.cumulative, position) };
  };

  let best = project(fromLegIndex);
  if (best.offsetM > STAY_ON_LEG_M) {
    for (let i = fromLegIndex + 1; i < track.legs.length; i++) {
      const candidate = project(i);
      if (candidate.offsetM < best.offsetM) best = candidate;
    }
  }

  // The bike leg usually ends at a station entrance, while the platform is on the
  // train line: standing on the platform, or moving at train speed, means the rider
  // has reached the train even if the bike leg isn't quite finished.
  const following = track.legs[best.i + 1];
  if (track.legs[best.i].leg.mode !== "TRANSIT" && following?.leg.mode === "TRANSIT") {
    const onLine = project(best.i + 1);
    const atStation = onLine.offsetM <= AT_STATION_M && onLine.alongM <= STATION_LENGTH_M && onLine.offsetM < best.offsetM;
    const onTrain = (speedMps ?? 0) > ON_TRAIN_MPS && onLine.offsetM <= STAY_ON_LEG_M * 3;
    if (atStation || onTrain) best = onLine;
  }

  const t = track.legs[best.i];
  const progress: Progress = {
    legIndex: best.i,
    alongM: best.alongM,
    remainingLegM: Math.max(0, t.lengthM - best.alongM),
    offRouteM: best.offsetM,
    point: best.point,
  };
  const steps = t.leg.steps ?? [];
  // Skip the departure step: the rider is already on it.
  const next = t.stepAlongM.findIndex((along, i) => i > 0 && along > best.alongM - STEP_NOW_M / 2);
  if (next !== -1) {
    progress.nextStep = steps[next];
    progress.distanceToNextStepM = Math.max(0, t.stepAlongM[next] - best.alongM);
  }
  return progress;
}

/** Distance left to the destination along the route, including train legs. */
export function remainingDistanceM(track: Track, progress: Progress): number {
  return track.legs.slice(progress.legIndex + 1).reduce((sum, l) => sum + l.lengthM, progress.remainingLegM);
}

export interface Arrival {
  /** Expected arrival at the destination, in ms since the epoch. */
  atMs: number;
  /** Whole minutes later than planned; 0 when on time or early. */
  delayMin: number;
  /** The first train the rider will probably miss at the current pace. */
  missed?: Leg;
}

/**
 * When the rider will arrive, from where they are now. Bike and push legs use
 * the planned pace for the distance left; trains keep their timetable (no live
 * delays, which would cost a Transitous call). Runs on the device only.
 */
export function estimateArrival(track: Track, progress: Progress, nowMs: number): Arrival {
  const legs = track.legs;
  const current = legs[progress.legIndex];
  let t: number;
  if (current.leg.mode === "TRANSIT") {
    t = Math.max(nowMs, Date.parse(current.leg.endTime));
  } else {
    const secPerM = current.lengthM > 0 ? current.leg.durationSec / current.lengthM : 0;
    t = nowMs + progress.remainingLegM * secPerM * 1000;
  }
  let missed: Leg | undefined;
  for (const { leg } of legs.slice(progress.legIndex + 1)) {
    if (leg.mode === "TRANSIT") {
      // A minute of slack: trains in Berlin rarely leave early, and the rider can run.
      const start = Date.parse(leg.startTime);
      const end = Date.parse(leg.endTime);
      if (t > start + 60_000) {
        missed ??= leg;
        // The next train's time is unknown without a new search; assume one leaves on arrival (optimistic).
        t += end - start;
      } else {
        t = end;
      }
    } else {
      t += leg.durationSec * 1000;
    }
  }
  const planned = Date.parse(legs[legs.length - 1].leg.endTime);
  // Whole minutes only: departures are planned to the minute, so a few seconds late is not a delay.
  return { atMs: t, delayMin: Math.max(0, Math.floor((t - planned) / 60_000)), missed };
}

const TURN: Record<string, { verb: string; arrow: string }> = {
  DEPART: { verb: "Head along", arrow: "↑" },
  CONTINUE: { verb: "Continue onto", arrow: "↑" },
  SLIGHTLY_LEFT: { verb: "Bear left onto", arrow: "↖" },
  LEFT: { verb: "Turn left onto", arrow: "←" },
  HARD_LEFT: { verb: "Turn sharp left onto", arrow: "↙" },
  SLIGHTLY_RIGHT: { verb: "Bear right onto", arrow: "↗" },
  RIGHT: { verb: "Turn right onto", arrow: "→" },
  HARD_RIGHT: { verb: "Turn sharp right onto", arrow: "↘" },
  UTURN_LEFT: { verb: "Make a U-turn onto", arrow: "↶" },
  UTURN_RIGHT: { verb: "Make a U-turn onto", arrow: "↷" },
  CIRCLE_CLOCKWISE: { verb: "At the roundabout, take", arrow: "↻" },
  CIRCLE_COUNTERCLOCKWISE: { verb: "At the roundabout, take", arrow: "↺" },
};

export function stepText(step: Step): { arrow: string; text: string } {
  if (step.direction === "STAIRS") return { arrow: "⚠", text: "Stairs ahead: push or carry your bike" };
  if (step.direction === "ELEVATOR") return { arrow: "⇅", text: "Take the elevator" };
  const turn = TURN[step.direction] ?? TURN.CONTINUE;
  return { arrow: turn.arrow, text: `${turn.verb} ${step.streetName || "the path"}` };
}
