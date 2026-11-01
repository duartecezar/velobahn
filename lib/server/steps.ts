// Turn MOTIS street steps into turn-by-turn instructions.
// Relative imports (no "@/" alias, no "server-only") so it can be run outside Next.js, e.g. with tsx.

import type { Step } from "../contract";
import { nearestIndex, turnAt, type LonLat } from "../geo";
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
    const sameWay = previous && (streetName === "" || streetName === previous.streetName);
    if (previous && raw.relativeDirection === "CONTINUE" && sameWay) {
      previous.distanceM += raw.distance;
      continue;
    }
    // An unnamed first piece (e.g. leaving a courtyard) takes the name of the street that follows.
    if (previous && previous.streetName === "" && raw.relativeDirection === "CONTINUE") {
      previous.streetName = streetName;
      previous.distanceM += raw.distance;
      continue;
    }

    const polyline = raw.polyline as MotisPolyline | undefined;
    if (typeof polyline?.points !== "string" || typeof polyline.precision !== "number") continue;
    const [at] = decodePolyline(polyline.points, polyline.precision);
    if (!at) continue;
    steps.push({ direction: raw.relativeDirection, streetName, distanceM: raw.distance, at });
  }

  // Fold very short pieces (e.g. 10 m of a side street at a junction) into the
  // previous instruction, so the rider doesn't get two prompts in a row.
  for (let i = steps.length - 2; i > 0; i--) {
    if (steps[i].distanceM < MIN_STEP_M) {
      steps[i - 1].distanceM += steps[i].distanceM;
      steps.splice(i, 1);
    }
  }

  // Transitous answers "CONTINUE" for every step, so work out the turns from the leg's shape.
  steps.forEach((step, i) => {
    if (step.direction !== "CONTINUE") return;
    step.direction = i === 0 ? "DEPART" : turnAt(legGeometry, nearestIndex(legGeometry, step.at));
  });

  return { steps, elevationUpM, elevationDownM };
}
