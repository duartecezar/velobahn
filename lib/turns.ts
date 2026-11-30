// Turn instructions that aren't turns: the route moving from the road onto a cycle track or the
// sidewalk beside it, and on along the same street (owner, 2026-11-30: "turn left", "turn right"
// while riding straight on). Both routers mark the change of way; the rider just keeps going.

import type { Step } from "./contract";
import { bearingDeg, cumulativeDistances, projectOnLine, type LonLat } from "./geo";

/** A shift sideways of less than this… */
export const JOG_SIDEWAYS_M = 15;
/** …back on the same heading within this far is no turn. */
export const JOG_BACK_WITHIN_M = 40;
/** The heading before and after may differ this much and still be the same. */
const SAME_HEADING_DEG = 20;
/** Headings are read over this length of line. */
const HEADING_OVER_M = 20;

const TURNS = new Set(["SLIGHTLY_LEFT", "LEFT", "HARD_LEFT", "SLIGHTLY_RIGHT", "RIGHT", "HARD_RIGHT", "KEEP_LEFT", "KEEP_RIGHT"]);

/** The point `m` metres along the line, clamped to its ends. */
function pointAt(line: LonLat[], cumulative: number[], m: number): LonLat {
  const total = cumulative[cumulative.length - 1];
  const at = Math.max(0, Math.min(total, m));
  const i = Math.max(1, cumulative.findIndex((c) => c >= at));
  const span = cumulative[i] - cumulative[i - 1];
  const t = span > 0 ? (at - cumulative[i - 1]) / span : 0;
  const [a, b] = [line[i - 1], line[i]];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

const angleBetween = (a: number, b: number) => Math.abs(((b - a + 540) % 360) - 180);

/**
 * Whether the manoeuvre `alongM` metres along the line is only a jog: the line comes back to the
 * heading it had before within JOG_BACK_WITHIN_M, less than JOG_SIDEWAYS_M to the side of where it
 * was heading. A real turn, or a move to a street further away, isn't.
 */
export function isJog(line: LonLat[], alongM: number, cumulative = cumulativeDistances(line)): boolean {
  const total = cumulative[cumulative.length - 1];
  const before = alongM - HEADING_OVER_M - JOG_SIDEWAYS_M;
  const after = alongM + JOG_BACK_WITHIN_M;
  if (before < 0 || after + HEADING_OVER_M > total) return false;
  const a = pointAt(line, cumulative, before);
  const b = pointAt(line, cumulative, before + HEADING_OVER_M);
  const c = pointAt(line, cumulative, after);
  const d = pointAt(line, cumulative, after + HEADING_OVER_M);
  const headingIn = bearingDeg(a, b);
  if (angleBetween(headingIn, bearingDeg(c, d)) > SAME_HEADING_DEG) return false;
  // A nearby preceding corner can skew the sampled heading into looking straight.
  // The approach to this turn must agree too, or its instruction stays.
  if (angleBetween(headingIn, bearingDeg(a, pointAt(line, cumulative, alongM))) > SAME_HEADING_DEG) return false;
  // How far to the side of the way it was heading the line is once back on its heading.
  const sideways = projectOnLine(ahead(a, b, 400), [0, 400], c).offsetM;
  return sideways < JOG_SIDEWAYS_M;
}

/** The straight line from a through b, `m` metres long. */
function ahead(a: LonLat, b: LonLat, m: number): LonLat[] {
  const len = Math.hypot((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180) * 111_320, (b[1] - a[1]) * 110_540);
  const k = len > 0 ? m / len : 0;
  return [a, [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]];
}

/**
 * The steps without the jogs, each one merged into the instruction before it (Continue). Steps are
 * placed by projecting them onto the line (as for v0.4.2's elevator cuts). The first step stays.
 */
export function withoutJogs(steps: Step[], line: LonLat[]): Step[] {
  if (steps.length < 2 || line.length < 2) return steps;
  const cumulative = cumulativeDistances(line);
  const out: Step[] = [];
  steps.forEach((step, i) => {
    const previous = out[out.length - 1];
    if (i > 0 && previous && TURNS.has(step.direction) && isJog(line, projectOnLine(line, cumulative, step.at).alongM, cumulative)) {
      out[out.length - 1] = { ...previous, distanceM: previous.distanceM + step.distanceM };
      return;
    }
    out.push(step);
  });
  return out;
}

/** Two turns to the same side this close together, ending the other way round, are one U-turn. */
const UTURN_WITHIN_M = 40;
const UTURN_MIN_DEG = 150;
const sideOf = (direction: string) => (/(^|_)LEFT$/.test(direction) ? "LEFT" : /(^|_)RIGHT$/.test(direction) ? "RIGHT" : null);

/**
 * Two turns to the same side close together that leave the rider going back the way they came
 * (across a dual carriageway, say) as one U-turn, with the street it leads onto.
 */
export function withUTurns(steps: Step[], line: LonLat[]): Step[] {
  if (steps.length < 3 || line.length < 2) return steps;
  const cumulative = cumulativeDistances(line);
  const total = cumulative[cumulative.length - 1];
  const where = steps.map((s) => projectOnLine(line, cumulative, s.at).alongM);
  const out: Step[] = [];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const next = steps[i + 1];
    const side = i > 0 && next ? sideOf(step.direction) : null;
    if (side && !step.direction.startsWith("SLIGHTLY") && sideOf(next.direction) === side && !next.direction.startsWith("SLIGHTLY")) {
      const gap = where[i + 1] - where[i];
      const inAt = where[i] - HEADING_OVER_M;
      const outAt = where[i + 1] + HEADING_OVER_M;
      if (gap >= 0 && gap <= UTURN_WITHIN_M && inAt >= 0 && outAt <= total) {
        const headingIn = bearingDeg(pointAt(line, cumulative, inAt), pointAt(line, cumulative, where[i]));
        const headingOut = bearingDeg(pointAt(line, cumulative, where[i + 1]), pointAt(line, cumulative, outAt));
        if (angleBetween(headingIn, headingOut) >= UTURN_MIN_DEG) {
          out.push({ ...next, direction: `UTURN_${side}`, at: step.at, distanceM: step.distanceM + next.distanceM });
          i++;
          continue;
        }
      }
    }
    out.push(step);
  }
  return out;
}
