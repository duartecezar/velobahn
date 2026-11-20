// Trip mode with any train that goes straight to the same get-off station (lib/other-trains.ts):
// another train leaving earlier while the rider waits, the train actually boarded, one to take
// when the planned train is cancelled or missed, and the next one when it never came. The list
// comes from one BVG call per train, near its station; this file is the part without network.

import type { Leg, OtherTrain } from "./contract";
import { formatClock } from "./format";

/** Our planned departure and the BVG's must be this close to be the same train (as in train-status.ts). */
const SAME_TRAIN_MS = 90_000;
/** A train that left this long ago can't be taken any more. */
const GONE_MS = 30_000;
/** The rider moved off more than this from our train's departure: maybe another train. */
export const BOARDED_OFF_MS = 2 * 60_000;
/**
 * The movement is seen a little after the train leaves (it must get going first), so a
 * train matches when it left up to 90 s before it, or up to 30 s after.
 */
const LEFT_BEFORE_MS = 90_000;
const LEFT_AFTER_MS = 30_000;

const departs = (t: OtherTrain) => Date.parse(t.time);
const arrives = (t: OtherTrain) => (t.arrival ? Date.parse(t.arrival) : Infinity);
/** The first to arrive, then the first to leave. */
const byArrival = (a: OtherTrain, b: OtherTrain) => arrives(a) - arrives(b) || departs(a) - departs(b);
const lineKey = (name: string) => name.replace(/\s+/g, "").toUpperCase();

/** Whether this train of the list is the planned one: same line, same planned minute. */
export function isOurTrain(leg: Leg, train: OtherTrain): boolean {
  const planned = Date.parse(leg.scheduledStartTime ?? leg.startTime);
  return (
    !!leg.lineName && lineKey(train.line) === lineKey(leg.lineName) && Math.abs(Date.parse(train.scheduledTime) - planned) <= SAME_TRAIN_MS
  );
}

/** When the planned train leaves: live from the list when it is there, else from the route. */
export function ourDepartureMs(leg: Leg, trains: OtherTrain[]): number {
  const ours = trains.find((t) => isOurTrain(leg, t));
  return ours ? departs(ours) : Date.parse(leg.startTime);
}

/** Running and not yet gone at `fromMs`. */
const takeable = (t: OtherTrain, fromMs: number) => !t.cancelled && departs(t) >= fromMs - GONE_MS;

/** Waiting for the planned train: another one leaving before it, the first to arrive. */
export function earlierTrain(leg: Leg, trains: OtherTrain[], nowMs: number): OtherTrain | null {
  const ours = ourDepartureMs(leg, trains);
  return trains.filter((t) => !isOurTrain(leg, t) && takeable(t, nowMs) && departs(t) < ours).sort(byArrival)[0] ?? null;
}

/**
 * The train to take from `fromMs`: the first to arrive among those still to leave. The planned
 * one counts too (a late train still on its way), unless `notOurs` (cancelled, or missed).
 */
export function nextTrain(leg: Leg, trains: OtherTrain[], fromMs: number, notOurs = false): OtherTrain | null {
  return trains.filter((t) => takeable(t, fromMs) && !(notOurs && isOurTrain(leg, t))).sort(byArrival)[0] ?? null;
}

/**
 * The train the rider boarded, from when they started moving off the platform: if that is more
 * than 2 min from the planned train's departure and another train left just then, that one.
 * Otherwise null, and the plan stands.
 */
export function boardedTrain(leg: Leg, trains: OtherTrain[], movedAtMs: number): OtherTrain | null {
  if (Math.abs(movedAtMs - ourDepartureMs(leg, trains)) <= BOARDED_OFF_MS) return null;
  const off = (t: OtherTrain) => movedAtMs - departs(t);
  const matching = trains.filter((t) => !t.cancelled && !isOurTrain(leg, t) && off(t) <= LEFT_BEFORE_MS && off(t) >= -LEFT_AFTER_MS);
  return matching.sort((a, b) => Math.abs(off(a)) - Math.abs(off(b)))[0] ?? null;
}

const minutesText = (ms: number) => (ms <= 0 ? "now" : `in ${Math.max(1, Math.round(ms / 60_000))} min`);

/** Under the waiting banner: "or S5 in 2 min · Pl. 3 · arr. 10:07". */
export function orTrainText(train: OtherTrain, nowMs: number): string {
  return [
    `or ${train.line} ${minutesText(departs(train) - nowMs)}`,
    train.track && `Pl. ${train.track}`,
    train.arrival && `arr. ${formatClock(train.arrival)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The red banner: "Your S7 is cancelled · take the S5 at 10:06, Pl. 3". */
export function cancelledText(leg: Leg, instead: OtherTrain): string {
  return `Your ${leg.lineName ?? "train"} is cancelled · take the ${instead.line} at ${formatClock(instead.time)}${instead.track ? `, Pl. ${instead.track}` : ""}`;
}

/** "You missed the S7 · next: S5 at 10:16". */
export function missedText(leg: Leg, next: OtherTrain): string {
  return `You missed the ${leg.lineName ?? "train"} · next: ${next.line} at ${formatClock(next.time)}`;
}
