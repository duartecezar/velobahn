// Trip mode with any train that goes straight to the same get-off station (lib/other-trains.ts):
// another train leaving earlier while the rider waits, the train actually boarded, one to take
// when the planned train is cancelled or missed, and the next one when it never came. The list
// comes from bounded BVG calls near each station; this file is the part without network.

import type { Itinerary, Leg, OtherTrain } from "./contract";
import { formatClock } from "./format";
import { distanceM, type LonLat } from "./geo";
import { compareOtherTrains, otherTrainKey } from "./other-trains";
import { isAvoided, type TrainType } from "./settings";
import { lineKey, trainKey } from "./train-status";
import { AT_STOP_M, BOARDING_M } from "./trip";

/** Our planned departure and the BVG's must be this close to be the same train (as in train-status.ts). */
const SAME_TRAIN_MS = 90_000;
/** A train that left this long ago can't be taken any more. */
const GONE_MS = 30_000;
/**
 * The movement is seen a little after the train leaves (it must get going first, and from the far
 * end of a long platform only once it is past the station), so a train matches when it left up to
 * 2 min before it, or up to 30 s after. About 30 s after is usual.
 */
const LEFT_BEFORE_MS = 2 * 60_000;
const LEFT_AFTER_MS = 30_000;
const MOVED_LAG_MS = 30_000;

const fitsMoveOff = (leftMs: number, movedAtMs: number) =>
  movedAtMs - leftMs <= LEFT_BEFORE_MS && movedAtMs - leftMs >= -LEFT_AFTER_MS;

const departs = (t: OtherTrain) => Date.parse(t.time);
const arrives = (t: OtherTrain) => (t.arrival ? Date.parse(t.arrival) : Infinity);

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
  return trains.filter((t) => !isOurTrain(leg, t) && takeable(t, nowMs) && departs(t) < ours).sort(compareOtherTrains)[0] ?? null;
}

/**
 * The train to take from `fromMs`: the first to arrive among those still to leave. The planned
 * one counts too (a late train still on its way), unless `notOurs` (cancelled, or missed).
 */
export function nextTrain(leg: Leg, trains: OtherTrain[], fromMs: number, notOurs = false): OtherTrain | null {
  return trains.filter((t) => takeable(t, fromMs) && !(notOurs && isOurTrain(leg, t))).sort(compareOtherTrains)[0] ?? null;
}

/** A train boarded instead of ours is chosen from where the rider is only when ours is this late, or more, to get there. */
const ARRIVED_MS = 60_000;
/** Fewer future trains than this in the list, while waiting: ask the BVG again. */
export const TRAINS_RUNNING_SHORT = 2;
/** Asking again: 30 s after an empty answer for the first three asks, else every 2 min; six asks in all per train. */
const ASK_AGAIN_EMPTY_MS = 30_000;
const ASK_AGAIN_MS = 2 * 60_000;
const EMPTY_ASKS = 3;
const MAX_ASKS = 6;

/**
 * Still in the boarding station this long after the train the trip has the rider on really left:
 * they missed it (owner, 2026-11-30). By then a train is a kilometre or more down the line.
 */
export const MISSED_IN_STATION_MS = 3 * 60_000;
/** Only a fix taken this long after the train left counts: just after it, the train itself is still in the station. */
const STILL_THERE_AFTER_MS = 2 * 60_000;
/**
 * Fixes in a station hall are often poor. One this imprecise, centred in the station, still can't
 * be a train that left minutes ago.
 */
const IN_STATION_FIX_M = 200;

/** A position from the phone, with when it was taken. */
export interface StationFix {
  at: LonLat;
  accuracyM: number;
  atMs: number;
}

/**
 * Whether this fix is in the train's boarding station: within AT_STOP_M of its stop, or at the
 * elevator the bike leg before it ends at (lib/elevator-legs.ts). Never between stations.
 */
export function inBoardingStation(leg: Leg, fix: StationFix, elevator?: { lat: number; lon: number }): boolean {
  if (fix.accuracyM > IN_STATION_FIX_M) return false;
  if (distanceM(fix.at, [leg.from.lon, leg.from.lat]) <= AT_STOP_M) return true;
  return !!elevator && distanceM(fix.at, [elevator.lon, elevator.lat]) <= BOARDING_M;
}

/**
 * Whether the rider missed the train the trip has them on: the latest fix, taken at least 2 min after
 * it really left (`leftMs`: the BVG's live time, else the timetable), still puts them in its boarding
 * station, and it left 3 min ago or more. A train held at the platform with a delay hasn't left yet.
 */
export function missedInStation(leg: Leg, leftMs: number, fix: StationFix | null, nowMs: number, elevator?: { lat: number; lon: number }): boolean {
  if (!fix || nowMs - leftMs < MISSED_IN_STATION_MS || fix.atMs - leftMs < STILL_THERE_AFTER_MS) return false;
  return inBoardingStation(leg, fix, elevator);
}

/** When the train the trip has the rider on left: another one boarded, else ours, live from the list when it is there. */
export function leftAtMs(leg: Leg, trains: OtherTrain[], boarded?: OtherTrain | null): number {
  return boarded ? departs(boarded) : ourDepartureMs(leg, trains);
}

/** Whether ours has gone without the rider: left by the BVG's live time, cancelled, or a minute past the timetable when the BVG doesn't list it. */
export function ourTrainGone(leg: Leg, trains: OtherTrain[], nowMs: number): boolean {
  const ours = trains.find((t) => isOurTrain(leg, t));
  if (ours) return ours.cancelled || departs(ours) < nowMs - GONE_MS;
  return nowMs >= Date.parse(leg.startTime) + 60_000;
}

/**
 * Standing at the station after ours has gone: the next train to leave for the same get-off station,
 * then the next, as each one goes without the rider (owner, 2026-11-28). Null while ours is still to
 * come, or with no other train known.
 */
export function rolledOnTrain(leg: Leg, trains: OtherTrain[], nowMs: number): OtherTrain | null {
  if (!ourTrainGone(leg, trains, nowMs)) return null;
  return (
    trains.filter((t) => takeable(t, nowMs) && !isOurTrain(leg, t)).sort((a, b) => departs(a) - departs(b) || arrives(a) - arrives(b))[0] ??
    null
  );
}

/** Trains in the list still to leave at `nowMs`. */
export function trainsToCome(trains: OtherTrain[], nowMs: number): number {
  return trains.filter((t) => takeable(t, nowMs)).length;
}

/** How often the BVG was asked for one train's list on this trip, and when last. */
export interface TrainsAsked {
  asks: number;
  lastMs: number;
}

/**
 * Whether to ask the BVG (again) for the trains to a get-off station: the first time; after an empty
 * answer, 30 s later for the first three asks, then every 2 min; and while waiting with fewer than 2
 * trains to come, every 2 min. Six asks at most per train, each one journey search of the "others" quota.
 */
export function trainsAskDue(asked: TrainsAsked | undefined, toCome: number | null, nowMs: number): boolean {
  if (!asked) return true;
  if (asked.asks >= MAX_ASKS) return false;
  if (toCome === null) return nowMs - asked.lastMs >= (asked.asks < EMPTY_ASKS ? ASK_AGAIN_EMPTY_MS : ASK_AGAIN_MS);
  return toCome < TRAINS_RUNNING_SHORT && nowMs - asked.lastMs >= ASK_AGAIN_MS;
}

/** The list after asking again: the new answer for the trains it has, the old one for those gone from it (one may be boarded). */
export function mergeTrains(known: OtherTrain[], fresh: OtherTrain[]): OtherTrain[] {
  const fresher = new Set(fresh.map(otherTrainKey));
  return [...known.filter((t) => !fresher.has(otherTrainKey(t))), ...fresh].sort(compareOtherTrains);
}

/**
 * The train the rider boarded, from when they started moving off the platform: the train whose
 * departure explains that moment best, ours included. Null when ours explains it at least as well,
 * or no train left then: the plan stands. An S8 three minutes before our S9 is told apart.
 */
export function boardedTrain(leg: Leg, trains: OtherTrain[], movedAtMs: number): OtherTrain | null {
  const off = (leftMs: number) => movedAtMs - leftMs;
  const fits = (leftMs: number) => fitsMoveOff(leftMs, movedAtMs);
  const miss = (leftMs: number) => Math.abs(off(leftMs) - MOVED_LAG_MS);
  const best = trains
    .filter((t) => !t.cancelled && !isOurTrain(leg, t) && fits(departs(t)))
    .sort((a, b) => miss(departs(a)) - miss(departs(b)))[0];
  if (!best) return null;
  const ours = ourDepartureMs(leg, trains);
  const cancelled = leg.cancelled || trains.some((t) => isOurTrain(leg, t) && t.cancelled);
  return !cancelled && fits(ours) && miss(ours) <= miss(departs(best)) ? null : best;
}

/**
 * On a train past its station when ours can't be the one: it hasn't left yet, or it should already
 * be at the get-off station while the rider is still well before it (a later train, after letting
 * some go). The rider took another train, even when the moment they moved off was never seen (no fix
 * on the platform, a phone in a pocket). Of the trains gone and not yet arrived, the one whose
 * timetable, at an even pace, puts it closest to where the rider is along the line.
 */
export function otherTrainBoarded(
  leg: Leg,
  trains: OtherTrain[],
  nowMs: number,
  on: { alongM: number; lengthM: number; stationM: number },
): OtherTrain | null {
  const ours = trains.find((t) => isOurTrain(leg, t));
  const ourArrivalMs = ours?.arrival ? Date.parse(ours.arrival) : Date.parse(leg.endTime);
  const notLeft = nowMs < ourDepartureMs(leg, trains) - LEFT_AFTER_MS;
  const alreadyThere = nowMs > ourArrivalMs + ARRIVED_MS && on.alongM < on.lengthM - on.stationM;
  if (!leg.cancelled && !ours?.cancelled && !notLeft && !alreadyThere) return null;
  const expectedM = (t: OtherTrain) => Math.min(1, (nowMs - departs(t)) / (arrives(t) - departs(t))) * on.lengthM;
  const miss = (t: OtherTrain) => Math.abs(expectedM(t) - on.alongM);
  return (
    trains
      .filter((t) => !t.cancelled && !isOurTrain(leg, t) && departs(t) <= nowMs && arrives(t) > nowMs)
      .sort((a, b) => miss(a) - miss(b))[0] ?? null
  );
}

/** Keep a known train; a position estimate cannot override a matching move-off observation. */
export function trainTaken(
  leg: Leg,
  trains: OtherTrain[],
  movedAtMs: number | undefined,
  nowMs: number,
  on: { alongM: number; lengthM: number; stationM: number } | null,
  known?: OtherTrain,
): OtherTrain | null {
  if (known) return known;
  // Null here can mean that the planned train won. Its later delay cannot put the rider on
  // another train just because the original timetable says it should have arrived already.
  if (movedAtMs !== undefined) {
    const other = boardedTrain(leg, trains, movedAtMs);
    if (other) return other;
    const ours = trains.find((t) => isOurTrain(leg, t));
    if (!leg.cancelled && !ours?.cancelled && fitsMoveOff(ourDepartureMs(leg, trains), movedAtMs)) return null;
  }
  return on ? otherTrainBoarded(leg, trains, nowMs, on) : null;
}

/**
 * Whether the red warning about our cancelled train, with New route, still shows: only until the
 * rider leaves on a train, any train, by the boarding detection (moved off the platform, or found
 * on one). From then on the banner is that train's (owner, 2026-11-28).
 */
export function cancelledWarning(cancelled: boolean, movedAtMs: number | undefined, boarded: OtherTrain | null | undefined): boolean {
  return cancelled && movedAtMs === undefined && !boarded;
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

/**
 * The trains that may be offered instead of ours (earlier, next, after a cancelled or missed one):
 * not of a type the rider leaves out (lib/settings.ts). Ours stays, whatever its type. Boarding
 * detection uses the whole list: an avoided train may be taken anyway.
 */
export function offeredTrains(leg: Leg, trains: OtherTrain[], avoid: readonly TrainType[]): OtherTrain[] {
  return avoid.length === 0 ? trains : trains.filter((t) => isOurTrain(leg, t) || !isAvoided(avoid, t.mode));
}

/**
 * The route as the map draws it on a trip: each train the rider took instead of the planned one
 * (`taken`, by the planned train's key, lib/train-status.ts trainKey) under its own line and colour
 * (BUG-082: another line was found, the map kept the planned one). Its line on the map stays the planned
 * one between the same stations, as no shape comes with the other train; one leaving them gets a
 * new route (TripPanel). The route itself, which the trip follows, is left as it was.
 */
export function withTrainsTaken(itinerary: Itinerary, taken: ReadonlyMap<string, OtherTrain>): Itinerary {
  if (taken.size === 0) return itinerary;
  let changed = false;
  const legs = itinerary.legs.map((leg): Leg => {
    if (leg.mode !== "TRANSIT") return leg;
    const other = taken.get(trainKey(leg));
    if (!other) return leg;
    changed = true;
    // The planned line's own colour goes: the other line's comes from its name (lib/line-colors.ts).
    const { color: _planned, headsign: _towards, ...rest } = leg;
    return { ...rest, lineName: other.line, transitMode: other.mode, ...(other.headsign ? { headsign: other.headsign } : {}) };
  });
  return changed ? { ...itinerary, legs } : itinerary;
}
