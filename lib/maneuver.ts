// The turn banner while riding, as Apple Maps on the iPhone shows it (owner, 2026-11-30): a drawn
// junction for the manoeuvre, the distance big, the street name as the main text (the glyph says what
// to do), a straight glyph with "Continue on …" while the next turn is more than 1 km away, and
// "Then" with the manoeuvre after it when that one follows within 150 m. No network here.

import type { Step } from "./contract";
import { STEP_NOW_M, stepText, type Progress, type Track } from "./trip";

/** Further than this, the banner says to go on along the street instead of showing the turn. */
export const FAR_TURN_M = 1000;
/** The manoeuvre after the next one shows ("Then") when it comes this soon after it. */
export const THEN_WITHIN_M = 150;

export type Side = "left" | "right";

/** What the glyph draws: angles in degrees from straight on, positive to the right. */
export type Glyph =
  | { kind: "straight" }
  | { kind: "turn"; angle: number }
  | { kind: "uturn"; side: Side }
  | { kind: "keep"; side: Side }
  | { kind: "roundabout"; exit?: number; clockwise: boolean }
  | { kind: "arrive" }
  /** Not a turn: stairs or an elevator, shown as a sign. */
  | { kind: "sign"; text: string };

const SIDE_ANGLE = { SLIGHTLY: 45, PLAIN: 90, HARD: 135 } as const;

export function glyphOf(step: Pick<Step, "direction" | "exit">): Glyph {
  const d = step.direction;
  if (d === "STAIRS") return { kind: "sign", text: "⚠" };
  if (d === "ELEVATOR") return { kind: "sign", text: "🛗" };
  if (d === "UTURN_LEFT" || d === "UTURN_RIGHT") return { kind: "uturn", side: d === "UTURN_LEFT" ? "left" : "right" };
  if (d === "KEEP_LEFT" || d === "KEEP_RIGHT") return { kind: "keep", side: d === "KEEP_LEFT" ? "left" : "right" };
  if (d === "CIRCLE_COUNTERCLOCKWISE" || d === "CIRCLE_CLOCKWISE") {
    return { kind: "roundabout", clockwise: d === "CIRCLE_CLOCKWISE", ...(step.exit ? { exit: step.exit } : {}) };
  }
  const turn = /^(SLIGHTLY_|HARD_)?(LEFT|RIGHT)$/.exec(d);
  if (!turn) return { kind: "straight" };
  const size = turn[1] === "SLIGHTLY_" ? SIDE_ANGLE.SLIGHTLY : turn[1] === "HARD_" ? SIDE_ANGLE.HARD : SIDE_ANGLE.PLAIN;
  return { kind: "turn", angle: turn[2] === "LEFT" ? -size : size };
}

/** "1.2 km"; "350 m" in steps of 50 m under 1 km; "70 m" in steps of 10 m under 100 m. */
export function maneuverDistance(m: number): string {
  if (m >= 975) return `${(Math.round(m / 100) / 10).toFixed(1)} km`;
  if (m >= 100) return `${Math.round(m / 50) * 50} m`;
  return `${Math.max(10, Math.round(m / 10) * 10)} m`;
}

export interface Maneuver {
  glyph: Glyph;
  /** "150 m", or "Now" right at it. */
  distance: string;
  /** The street to turn onto; the action in words when there is no name. */
  text: string;
  /** The whole instruction, for screen readers: "Turn right onto Karl-Marx-Allee". */
  label: string;
  /** The manoeuvre right after it. */
  then?: { glyph: Glyph; label: string };
}

/** Whether a step's instruction has a street name to show instead of words. */
const named = (step: Step) => !step.unnamed && step.streetName !== "";

/** The banner for the next manoeuvre on a bike or push leg; null when none is left. */
export function maneuverOf(track: Track, progress: Progress): Maneuver | null {
  const current = track.legs[progress.legIndex];
  const steps = current.leg.steps ?? [];
  const i = progress.nextStepIndex;
  if (i === undefined || progress.distanceToNextStepM === undefined || !steps[i]) return null;
  const step = steps[i];
  const toGo = progress.distanceToNextStepM;
  const words = stepText(step).text;
  const distance = toGo <= STEP_NOW_M ? "Now" : maneuverDistance(toGo);
  const sign = step.direction === "STAIRS" || step.direction === "ELEVATOR";
  if (toGo > FAR_TURN_M && !sign) {
    // The street being ridden: the one the last manoeuvre led onto.
    const street = steps.slice(0, i).reverse().find(named)?.streetName;
    const text = street ? `Continue on ${street}` : "Continue";
    return { glyph: { kind: "straight" }, distance, text, label: `${text}, ${distance}` };
  }
  const maneuver: Maneuver = {
    glyph: glyphOf(step),
    distance,
    text: named(step) && !sign ? step.streetName : words,
    label: `${words}, ${distance === "Now" ? "now" : `in ${distance}`}`,
  };
  const after = steps[i + 1];
  const gap = current.stepAlongM[i + 1] - current.stepAlongM[i];
  if (after && gap <= THEN_WITHIN_M) maneuver.then = { glyph: glyphOf(after), label: `Then ${stepText(after).text}` };
  return maneuver;
}
