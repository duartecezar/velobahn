// Pausing a trip, and asking when it seems to be on a break (owner, 2026-11-29: stopping mid-trip
// to shop, the trip kept counting). While paused only the blue dot moves: no clock, no arrival
// estimate, no route or train checks, no distance. The app never ends a trip by itself because
// of time: it asks. No network here.

import type { Itinerary, Leg, OtherTrain } from "./contract";
import { distanceM, type LonLat } from "./geo";
import { pausedSoFar } from "./history";
import {
  AT_STOP_M,
  atDestinationSince,
  offRouteAfter,
  ON_ROUTE,
  PRECISE_FIX_M,
  STATION_LENGTH_M,
  type OffRoute,
  type Progress,
  type Track,
} from "./trip";
import type { TrainType } from "./settings";
import { nextTrain, offeredTrains, ourTrainGone } from "./trip-trains";

/** Standing within this of one spot for STOPPED_MS, on a bike leg, looks like a break. */
export const STOPPED_M = 40;
export const STOPPED_MS = 5 * 60_000;
/** A trip running this long, and LONG_TRIP_FACTOR times its planned duration, looks like a break too. */
export const LONG_TRIP_MS = 15 * 60_000;
export const LONG_TRIP_FACTOR = 1.5;
/** Keep going: not asked again for this long. */
export const KEEP_GOING_MS = 15 * 60_000;
/** Back after this long in the background, the question comes at once when a break looks likely. */
export const LONG_HIDDEN_MS = 10 * 60_000;

/** The trip's own clock: when it started, how long it was planned to take at Start, and its pauses. */
export interface TripClock {
  startedAt: number;
  plannedMs: number;
  /** The arrival planned at Start, for "−2 min" or "+3 min" (lib/trip.ts, arrivalDelta); absent means the route's own. */
  plannedArrivalMs?: number;
  pausedMs?: number;
  /** The pause under way; absent while the trip runs. */
  pausedAt?: number;
}

/**
 * The arrival planned at Start: the route's own; a ride without trains started later than its search
 * planned arrives as much later (a train waits for no one, so a route with one keeps its time).
 */
export function plannedArrivalMs(itinerary: Itinerary, startedAt: number): number {
  const end = Date.parse(itinerary.endTime);
  return itinerary.legs.some((l) => l.mode === "TRANSIT") ? end : Math.max(end, startedAt + itinerary.durationSec * 1000);
}

/** Time the trip has been running, its pauses left out. */
export function movingMs(clock: TripClock, nowMs: number): number {
  return Math.max(0, nowMs - clock.startedAt - pausedSoFar(clock, nowMs));
}

/** The time the trip's estimates go by: stopped at the start of a pause. */
export function tripNowMs(clock: Pick<TripClock, "pausedAt">, nowMs: number): number {
  return clock.pausedAt ?? nowMs;
}

/** Where the rider has stood, since when, and the last fix that said so. */
export interface Stopped {
  at: LonLat;
  sinceMs: number;
  lastMs: number;
}

/** One more fix: within STOPPED_M of the spot it keeps standing, else it starts again from here. Imprecise fixes say nothing. */
export function stoppedAfter(stopped: Stopped | null, at: LonLat, accuracyM: number, ms: number): Stopped | null {
  if (accuracyM > PRECISE_FIX_M) return stopped;
  if (!stopped || distanceM(stopped.at, at) > STOPPED_M) return { at, sinceMs: ms, lastMs: ms };
  return { ...stopped, lastMs: ms };
}

/**
 * How long the rider has stood still. A phone lying still may stop sending fixes, so the time runs on
 * without them; but after the page was hidden (the phone locked while riding on), only a fix since
 * it came back can say the rider is still there.
 */
export function stoppedForMs(stopped: Stopped | null, nowMs: number, visibleSinceMs: number): number {
  return stopped && stopped.lastMs >= visibleSinceMs ? nowMs - stopped.sinceMs : 0;
}

/** On a bike or push leg, and not at the station of the train to wait for. */
export function mayBeOnBreak(track: Track, progress: Progress | null): boolean {
  if (!progress) return false;
  const here = track.legs[progress.legIndex];
  if (here.leg.mode === "TRANSIT") return false;
  const next = track.legs[progress.legIndex + 1]?.leg;
  return !(next?.mode === "TRANSIT" && progress.remainingLegM <= AT_STOP_M);
}

export type BreakReason = "stopped" | "long";

/**
 * Whether to ask "Taking a break?": stopped for 5 min on a bike leg away from the station, or
 * running at least 15 min and half again as long as planned. Never while paused, nor until
 * `quietUntilMs` after Keep going.
 */
export function breakQuestion(o: {
  clock: TripClock;
  nowMs: number;
  stoppedMs: number;
  onBikeLeg: boolean;
  quietUntilMs: number;
}): BreakReason | null {
  if (o.clock.pausedAt !== undefined || o.nowMs < o.quietUntilMs) return null;
  if (o.onBikeLeg && o.stoppedMs >= STOPPED_MS) return "stopped";
  const running = movingMs(o.clock, o.nowMs);
  return running >= LONG_TRIP_MS && running >= o.clock.plannedMs * LONG_TRIP_FACTOR ? "long" : null;
}

/** What the trip watches from fix to fix, to leave the route, to arrive, and to stand still. */
export interface Watch {
  offRoute: OffRoute;
  atDestinationSince: number | null;
  stopped: Stopped | null;
  /** Paused, since when the rider has been at the destination (lib/trip.ts, atDestinationPaused). */
  pausedThereSince: number | null;
}

export const WATCH_START: Watch = {
  offRoute: ON_ROUTE,
  atDestinationSince: null,
  stopped: null,
  pausedThereSince: null,
};

/**
 * One more fix. While paused only arriving is watched, by its own rule (lib/trip.ts,
 * atDestinationPaused); on Resume it all starts again: the route is left by the usual rule only from
 * then on, and standing still counts only from then.
 */
export function watchFix(
  watch: Watch,
  fix: {
    paused: boolean;
    track: Track;
    progress: Progress;
    at: LonLat;
    accuracyM: number;
    speedMps: number | null;
    /** At the destination by this fix (lib/trip.ts, atDestination); paused, by atDestinationPaused. */
    there: boolean | null;
    nowMs: number;
  },
): Watch {
  if (fix.paused) return { ...WATCH_START, pausedThereSince: atDestinationSince(watch.pausedThereSince, fix.there, fix.nowMs) };
  return {
    offRoute: offRouteAfter(watch.offRoute, fix.track, fix.progress, fix.nowMs, { accuracyM: fix.accuracyM, speedMps: fix.speedMps }),
    atDestinationSince: atDestinationSince(watch.atDestinationSince, fix.there, fix.nowMs),
    stopped: stoppedAfter(watch.stopped, fix.at, fix.accuracyM, fix.nowMs),
    pausedThereSince: null,
  };
}

/** The train still to take: the one whose platform the rider is on, or the next train leg ahead; none on board. */
export function trainAhead(track: Track, progress: Progress): Leg | null {
  const here = track.legs[progress.legIndex].leg;
  if (here.mode === "TRANSIT") return progress.alongM <= STATION_LENGTH_M ? here : null;
  return track.legs.slice(progress.legIndex + 1).find((l) => l.leg.mode === "TRANSIT")?.leg ?? null;
}

/**
 * Back from a pause, besides leaving the route: a new route when the train to take has gone and no
 * other train to the same get-off station leaves once the rider gets there (`reachMs`). With one, the
 * banner rolls on to it as when letting trains go (lib/trip-trains.ts, rolledOnTrain).
 */
export function rerouteOnResume(train: Leg | null, trains: OtherTrain[], reachMs: number, nowMs: number, avoid: readonly TrainType[] = []): boolean {
  return train !== null && ourTrainGone(train, trains, nowMs) && !nextTrain(train, offeredTrains(train, trains, avoid), Math.max(nowMs, reachMs), true);
}

/** "Paused", then "Paused · 12 min". */
export function pausedText(pausedAt: number, nowMs: number): string {
  const min = Math.floor((nowMs - pausedAt) / 60_000);
  return min < 1 ? "Paused" : `Paused · ${min} min`;
}
