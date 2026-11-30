// Turn MOTIS street steps into turn-by-turn instructions.
// Relative imports (no "@/" alias, no "server-only") so it can be run outside Next.js, e.g. with tsx.

import type { Step } from "../contract";
import { nearestIndex, turnAt, type LonLat } from "../geo";
import { withoutJogs, withUTurns } from "../turns";
import { decodePolyline } from "./polyline";

interface MotisStep {
  relativeDirection?: unknown;
  streetName?: unknown;
  distance?: unknown;
  polyline?: unknown;
  elevationUp?: unknown;
  elevationDown?: unknown;
}

interface MotisPolyline {
  points?: unknown;
  precision?: unknown;
}

const MIN_STEP_M = 20;
/** Turns that make a piece of the same street an instruction of its own. */
const TURNING = new Set(["LEFT", "RIGHT", "HARD_LEFT", "HARD_RIGHT", "UTURN_LEFT", "UTURN_RIGHT"]);

interface StreetDetails {
  steps: Step[];
  elevationUpM: number;
  elevationDownM: number;
}

/**
 * MOTIS returns one step per OpenStreetMap way segment (70+ per bike leg, mostly
 * "CONTINUE" on the same street). Merge them into one instruction per manoeuvre.
 */
export function mapSteps(value: unknown, legGeometry: LonLat[]): StreetDetails | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const steps: Step[] = [];
  let elevationUpM = 0;
  let elevationDownM = 0;

  for (const raw of value as MotisStep[]) {
    if (typeof raw.relativeDirection !== "string" || typeof raw.distance !== "number") continue;
    if (typeof raw.elevationUp === "number") elevationUpM += raw.elevationUp;
    if (typeof raw.elevationDown === "number") elevationDownM += raw.elevationDown;

    const streetName = typeof raw.streetName === "string" ? raw.streetName : "";
    const previous = steps[steps.length - 1];
    const polyline = raw.polyline as MotisPolyline | undefined;
    const [at] =
      typeof polyline?.points === "string" && typeof polyline.precision === "number" ? decodePolyline(polyline.points, polyline.precision) : [];
    // A street that keeps its name round a corner, or its other carriageway (a U-turn), still turns:
    // only a piece the line runs straight on from is the same instruction (owner, 2026-11-30).
    const straightOn = !at || !TURNING.has(turnAt(legGeometry, nearestIndex(legGeometry, at)));
    const sameWay = previous && (streetName === "" || streetName === previous.streetName);
    if (previous && raw.relativeDirection === "CONTINUE" && sameWay && straightOn) {
      previous.distanceM += raw.distance;
      continue;
    }
    // An unnamed first piece (e.g. leaving a courtyard) takes the name of the street that follows.
    if (previous && previous.streetName === "" && raw.relativeDirection === "CONTINUE" && straightOn) {
      previous.streetName = streetName;
      previous.distanceM += raw.distance;
      continue;
    }

    if (!at) continue;
    steps.push({ direction: raw.relativeDirection, streetName, distanceM: raw.distance, at });
  }

  // Transitous answers "CONTINUE" for every step, so work out the turns before
  // folding short pieces: a short crossing can still contain a real turn.
  steps.forEach((step, i) => {
    if (step.direction !== "CONTINUE") return;
    step.direction = i === 0 ? "DEPART" : turnAt(legGeometry, nearestIndex(legGeometry, step.at));
  });

  // Only a short piece that continues straight can join the previous instruction.
  for (let i = steps.length - 2; i > 0; i--) {
    if (steps[i].distanceM < MIN_STEP_M && steps[i].direction === "CONTINUE") {
      steps[i - 1].distanceM += steps[i].distanceM;
      steps.splice(i, 1);
    }
  }

  // Two turns across a dual carriageway are one U-turn; a step onto the cycle track beside the road is none.
  return { steps: withoutJogs(withUTurns(steps, legGeometry), legGeometry), elevationUpM, elevationDownM };
}
