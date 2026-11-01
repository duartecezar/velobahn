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
  /** The next manoeuvre on a BIKE/WALK leg, if any is left. */
  nextStep?: Step;
  distanceToNextStepM?: number;
}

/**
 * Where the rider is on the route. Progress only moves forward: legs before
 * `fromLegIndex` are ignored, so a bike path that runs back along an earlier
 * leg doesn't send the rider backwards.
 */
export function locate(track: Track, position: LonLat, fromLegIndex: number): Progress {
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

  const t = track.legs[best.i];
  const progress: Progress = {
    legIndex: best.i,
    alongM: best.alongM,
    remainingLegM: Math.max(0, t.lengthM - best.alongM),
    offRouteM: best.offsetM,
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
