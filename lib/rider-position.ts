// Where the rider's arrow is drawn, from fix to fix (owner, 2026-11-30: it trembled side to side, the
// more so the further from the route). The arrow was drawn on the route within 25 m of it and where
// GPS put it beyond, so fixes around 25 m off made it jump between the two, a jump as big as the
// distance; and at a walk the GPS course turns every way. Now: snapping with hysteresis, moves
// smaller than the fix's accuracy ignored while slow, a light smoothing, and a steadier heading.
// Runs on the device only.

import { distanceM, type LonLat } from "./geo";
import { PRECISE_FIX_M, SNAP_M, TRAIN_SNAP_M } from "./trip";

/** Drawn on the route from SNAP_M (25 m) off it, or TRAIN_SNAP_M (200 m) on a train, until this much further. */
const UNSNAP_EXTRA_M = 15;
const TRAIN_UNSNAP_EXTRA_M = 60;
/** Slower than this the rider is walking or standing: the GPS course is unreliable. */
export const SLOW_MPS = 2;
/** Faster than this, the course gives the heading again. */
const COURSE_AGAIN_MPS = 2.5;
/** Moving, the arrow goes most of the way to each fix; slow, half of it. */
const MOVING_SHARE = 0.7;
const SLOW_SHARE = 0.5;
/** Heading changes smaller than this are noise. */
const HEADING_STEP_DEG = 8;

export interface Shown {
  position: LonLat;
  heading: number | null;
  /** Drawn on the route line rather than where GPS puts it. */
  snapped: boolean;
  /** Heading from the GPS course (moving) rather than the compass. */
  byCourse: boolean;
}

export interface ShownFix {
  /** Where GPS puts the rider, and the closest point of the route. */
  raw: LonLat;
  onRoute: LonLat;
  offRouteM: number;
  onTrain: boolean;
  accuracyM: number;
  speedMps: number | null;
  /** GPS course, and the compass, in degrees from north. */
  course: number | null;
  compass: number | null;
}

const turn = (a: number, b: number) => ((b - a + 540) % 360) - 180;

/** Where to draw the rider after one more fix, from where they were drawn. */
export function nextShown(before: Shown | null, fix: ShownFix): Shown {
  const snapIn = fix.onTrain ? TRAIN_SNAP_M : SNAP_M;
  const snapOut = snapIn + (fix.onTrain ? TRAIN_UNSNAP_EXTRA_M : UNSNAP_EXTRA_M);
  const snapped = fix.offRouteM <= (before?.snapped ? snapOut : snapIn);
  const target = snapped ? fix.onRoute : fix.raw;
  // Missing speed does not mean standing still: keep a valid course usable.
  const byCourse = fix.course != null && Number.isFinite(fix.course) &&
    (fix.speedMps == null || fix.speedMps >= (before?.byCourse ? SLOW_MPS : COURSE_AGAIN_MPS));
  let heading = byCourse ? fix.course : fix.compass;
  if (heading != null && before?.heading != null && Math.abs(turn(before.heading, heading)) < HEADING_STEP_DEG) heading = before.heading;
  heading ??= before?.heading ?? null;
  if (!before) return { position: target, heading, snapped, byCourse };
  // No speed from the phone: not known to be slow, so nothing is held back.
  const slow = fix.speedMps != null && fix.speedMps < SLOW_MPS;
  // Slow, a move within the fix's own error is the error (capped: a poor fix would freeze a walk).
  if (slow && distanceM(before.position, target) < Math.min(fix.accuracyM, PRECISE_FIX_M)) {
    return { position: before.position, heading, snapped, byCourse };
  }
  const k = slow ? SLOW_SHARE : MOVING_SHARE;
  const position: LonLat = [before.position[0] + (target[0] - before.position[0]) * k, before.position[1] + (target[1] - before.position[1]) * k];
  return { position, heading, snapped, byCourse };
}
