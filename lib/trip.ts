// Follow the rider along an itinerary using the phone's GPS position.
// Everything here runs on the device; positions are never sent anywhere.

import type { Itinerary, Leg, Step } from "./contract";
import { cumulativeDistances, distanceM, projectOnLine, type LonLat } from "./geo";

/** Within this distance of the current leg we don't look at other legs (avoids jumping to a train line next to the bike path). */
const STAY_ON_LEG_M = 30;
/** Further than this from the route counts as off route. */
export const OFF_ROUTE_M = 60;
/** A manoeuvre this close is announced as "now" instead of "in N m". */
export const STEP_NOW_M = 15;
/** This close to the train line at the boarding station counts as being at the station. */
const AT_STATION_M = 40;
/** This close to the end of a bike leg before a train, the rider is at the station and only has to board. */
export const BOARDING_M = 40;
/** Only the first part of a transit leg is the station; further along the rider is on the train. */
export const STATION_LENGTH_M = 400;
/** Faster than this (about 30 km/h) near a train line, the rider is on the train, not on the bike. */
export const ON_TRAIN_MPS = 8.5;
/**
 * Within this of the boarding stop along the line, and slower than a train, the rider is still
 * on the platform: waiting, however late it is. Time alone never puts them on the train.
 */
export const AT_STOP_M = 150;
/**
 * A fix less precise than this can't take the rider past a train leg.
 * Inside a train the phone can put the rider a kilometre away for a moment,
 * and progress never comes back once it has moved on.
 */
export const PRECISE_FIX_M = 50;
/** Closer than this to the route, the position is drawn on the route line instead of where GPS puts it. */
export const SNAP_M = 25;
/** On a train, closer than this to the line, the position is drawn on the line: GPS is poor inside a moving train. */
export const TRAIN_SNAP_M = 200;
/** This close to the destination, or to the end of the route, the rider is there. */
const ARRIVE_RADIUS_M = 30;
/** A less precise fix says nothing about arriving, in either direction. */
const ARRIVE_MAX_ACCURACY_M = 50;
/** Arriving at the path end instead of the pin requires this little route left. */
const ARRIVE_ROUTE_LEFT_M = 100;
/** With no stop list, this long before the train reaches the station by where it is: get off at the next stop. */
const GET_OFF_BEFORE_MS = 90_000;
/** With no stop list, this close to the station to get off at along the line: get off at the next stop. */
const GET_OFF_WITHIN_M = 800;
/** A fix this recent and this precise draws the rider on the route (lib/trip.ts, locate). */
export const FRESH_FIX_MS = 30_000;
export const FRESH_FIX_M = 150;
/**
 * Only a fix this recent and this precise can say get off (owner, 2026-12-16): the banner, the voice
 * and the screen reader alike. Without one, underground or back from the background, they wait.
 */
export const FIRM_FIX_MS = 20_000;
export const FIRM_FIX_M = 100;
/** A firm fix at train speed this far past the station to get off at: the rider stayed on (owner, 2026-12-04). */
export const STAYED_ON_M = 500;
/** At train speed this far from our train's line, surely, beyond the fix's accuracy: on another train. */
export const OTHER_LINE_M = 300;
/** Past a stop by this much counts as having left it. */
const PAST_STOP_M = 50;
/** Slower than this, the rider is standing, not on a moving train. */
const STANDING_MPS = 2;
/** A minute of slack before a train counts as missed: trains in Berlin rarely leave early, and the rider can run. */
export const MISSED_AFTER_MS = 60_000;
/** A fix's own time further than this from the page's clock is not believed (another clock, a wrong unit). */
const FIX_TIME_TRUSTED_MS = 10 * 60_000;
/** Staying there this long ends the trip, so riding past it or one wild fix doesn't. */
export const ARRIVE_AFTER_MS = 5_000;
/**
 * Paused, the rider walks: this close to the destination with a good fix, for this long, ends the
 * trip all the same (owner, 2026-11-30). Walking is less precise than riding the route, hence the radius.
 */
export const PAUSED_ARRIVE_RADIUS_M = 50;
export const PAUSED_ARRIVE_AFTER_MS = 10_000;
/** Ending the trip further than this from the destination asks first. */
export const END_CONFIRM_M = 100;

interface TrackLeg {
  leg: Leg;
  cumulative: number[];
  lengthM: number;
  /** Distance from the leg start to each step's manoeuvre. */
  stepAlongM: number[];
  /** Distance from the leg start to each stop the train passes. */
  stopAlongM: number[];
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
        stepAlongM: (leg.steps ?? []).map((s) => projectOnLine(leg.geometry, cumulative, s.at).alongM),
        // Stops sit between the points of a simplified line, so they are projected onto it.
        stopAlongM: (leg.stops ?? []).map((s) => projectOnLine(leg.geometry, cumulative, [s.lon, s.lat]).alongM),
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
  /** The next manoeuvre on a BIKE/WALK leg, if any is left, and its index among the leg's steps. */
  nextStep?: Step;
  nextStepIndex?: number;
  distanceToNextStepM?: number;
}

/**
 * Where the rider is on the route. Progress only moves forward: legs before
 * `fromLegIndex` are ignored, so a bike path that runs back along an earlier
 * leg doesn't send the rider backwards.
 */
export function locate(
  track: Track,
  position: LonLat,
  fromLegIndex: number,
  speedMps?: number | null,
  accuracyM?: number | null,
): Progress {
  const project = (i: number) => {
    const t = track.legs[i];
    return { i, ...projectOnLine(t.leg.geometry, t.cumulative, position) };
  };

  let best = project(fromLegIndex);
  const precise = accuracyM == null || accuracyM <= PRECISE_FIX_M;
  if (best.offsetM > STAY_ON_LEG_M) {
    for (let i = fromLegIndex + 1; i < track.legs.length; i++) {
      if (!precise && track.legs[i - 1].leg.mode === "TRANSIT") break;
      const current = track.legs[best.i];
      // Keep a train found in this search too: the first fix after boarding may still
      // start on the bike approach, with a later bike path beside the train line.
      if (current.leg.mode === "TRANSIT") {
        const beforeGetOff = current.lengthM - best.alongM > STATION_LENGTH_M;
        if ((speedMps ?? 0) > ON_TRAIN_MPS || best.offsetM <= (beforeGetOff ? TRAIN_SNAP_M : STAY_ON_LEG_M)) break;
      }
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
    progress.nextStepIndex = next;
    progress.distanceToNextStepM = Math.max(0, t.stepAlongM[next] - best.alongM);
  }
  return progress;
}

/** Distance left to the destination along the route, including train legs. */
export function remainingDistanceM(track: Track, progress: Progress): number {
  return track.legs.slice(progress.legIndex + 1).reduce((sum, l) => sum + l.lengthM, progress.remainingLegM);
}

/**
 * Whether this fix puts the rider at the destination: true, false, or null when the
 * fix is too imprecise to tell. Only on the final leg, or off the route: a route that
 * passes close to its own destination earlier on doesn't end the trip.
 */
export function atDestination(
  track: Track,
  progress: Progress,
  destination: LonLat,
  position: LonLat,
  accuracyM: number,
  speedMps?: number | null,
): boolean | null {
  const lastLeg = progress.legIndex === track.legs.length - 1;
  if (!lastLeg && progress.offRouteM <= OFF_ROUTE_M) return false;
  if (accuracyM > ARRIVE_MAX_ACCURACY_M) return null;
  if ((speedMps ?? 0) > ON_TRAIN_MPS) return false;
  // At the destination, whichever way the rider came.
  if (distanceM(position, destination) <= ARRIVE_RADIUS_M) return true;
  // The route ends on the nearest path, which can be far from a pin in a park or a big building.
  const routeEnd = track.legs[progress.legIndex].leg.geometry.at(-1);
  return lastLeg && progress.remainingLegM <= ARRIVE_ROUTE_LEFT_M && !!routeEnd && distanceM(position, routeEnd) <= ARRIVE_RADIUS_M;
}

/** Since when the rider has been at the destination, after one more fix. An imprecise fix changes nothing. */
export function atDestinationSince(since: number | null, at: boolean | null, nowMs: number): number | null {
  if (at === null) return since;
  return at ? (since ?? nowMs) : null;
}

/**
 * When a fix was taken, from GeolocationPosition.timestamp: a delayed callback, or a cached position
 * handed over first, is not a new observation. WebKit gives it in microseconds, not the milliseconds
 * of the spec (seen in Safari's engine, 2026-11-30); seconds are read too. A time that still isn't
 * within 10 min of the page's clock is not believed: the time the fix arrived. Never in the future.
 */
export function fixTimeMs(timestamp: number | null | undefined, nowMs: number): number {
  if (typeof timestamp !== "number" || !Number.isFinite(timestamp) || timestamp <= 0) return nowMs;
  const ms = timestamp > 1e14 ? timestamp / 1000 : timestamp < 1e11 ? timestamp * 1000 : timestamp;
  return Math.abs(nowMs - ms) <= FIX_TIME_TRUSTED_MS ? Math.min(ms, nowMs) : nowMs;
}

export function hasArrived(since: number | null, nowMs: number, afterMs = ARRIVE_AFTER_MS): boolean {
  return since !== null && nowMs - since >= afterMs;
}

/**
 * Paused, whether this fix puts the rider at the destination: within 50 m of it, whatever the route,
 * or null when the fix is too imprecise to tell.
 */
export function atDestinationPaused(destination: LonLat, position: LonLat, accuracyM: number, speedMps?: number | null): boolean | null {
  if (accuracyM > ARRIVE_MAX_ACCURACY_M) return null;
  if ((speedMps ?? 0) > ON_TRAIN_MPS) return false;
  return distanceM(position, destination) <= PAUSED_ARRIVE_RADIUS_M;
}

/** Whether End asks first: further than 100 m from the destination, or nowhere known. */
export function endNeedsConfirm(position: LonLat | null, destination: LonLat): boolean {
  return position === null || distanceM(position, destination) > END_CONFIRM_M;
}

/** On the platform: before departure and not yet moving along the line (a late train has left once it has). */
export function waitingForTrain(leg: Leg, progress: Progress, nowMs: number): boolean {
  return leg.mode === "TRANSIT" && nowMs < Date.parse(leg.startTime) && progress.alongM <= STATION_LENGTH_M;
}

/**
 * Whether this fix is the rider moving off on a train: on a train leg, past the platform and
 * not walking, or at train speed, after a fix that had them in its station or at the end of the bike leg to it.
 * From further along a long platform than its stop, only past the station. Its time tells which
 * train they boarded (lib/trip-trains.ts).
 */
export function movedOffOnTrain(track: Track, before: Progress | null, now: Progress, speedMps?: number | null): boolean {
  if (!before || track.legs[now.legIndex].leg.mode !== "TRANSIT") return false;
  const sameLeg = before.legIndex === now.legIndex;
  const wasThere = sameLeg ? before.alongM <= STATION_LENGTH_M : before.legIndex === now.legIndex - 1 && before.remainingLegM < STATION_LENGTH_M;
  const pastM = sameLeg && before.alongM > AT_STOP_M ? STATION_LENGTH_M : AT_STOP_M;
  // Walking along a long platform is not moving off.
  const moving = speedMps == null || speedMps > STANDING_MPS;
  return wasThere && ((now.alongM > pastM && moving) || (speedMps ?? 0) > ON_TRAIN_MPS);
}

/**
 * The moment of the trip, which decides how the banner looks, and what the voice and the screen
 * reader say. Position decides when it is fresh; otherwise the timetable does, except getting off:
 * only a firm fix says that (owner, 2026-12-16; a later train than planned was told two stops early).
 */
export type Moment =
  | { kind: "riding" }
  | { kind: "waiting"; leg: Leg; startMs: number }
  /** `located`: a firm fix has the rider on this train. */
  | { kind: "on-train"; leg: Leg; stopsLeft: number | null; minutes: number; arrivalMs: number; located: boolean }
  | { kind: "get-off"; leg: Leg; here: boolean };

export interface Gps {
  /** A recent, usable fix: false with no fix, an old one (a tunnel) or a very imprecise one. */
  fresh: boolean;
  /** Recent and precise enough to say get off (FIRM_FIX_MS, FIRM_FIX_M). */
  firm?: boolean;
  speedMps?: number | null;
}

/** What the last fix is good for now: drawing the rider (fresh), and saying get off (firm). */
export function gpsOf(fix: { atMs: number; accuracyM: number; speedMps?: number | null } | null, nowMs: number): Gps {
  if (!fix) return { fresh: false, firm: false };
  const ageMs = nowMs - fix.atMs;
  return {
    fresh: ageMs < FRESH_FIX_MS && fix.accuracyM <= FRESH_FIX_M,
    firm: ageMs < FIRM_FIX_MS && fix.accuracyM <= FIRM_FIX_M,
    speedMps: fix.speedMps,
  };
}

const NO_FIX: Gps = { fresh: false };

/** The planned time at a point along a train leg, between the times of the stops around it. */
function plannedAtMs(current: TrackLeg, alongM: number): number {
  const { leg } = current;
  const points: [number, number][] = [[0, Date.parse(leg.startTime)]];
  (leg.stops ?? []).forEach((stop, i) => {
    const t = Date.parse(stop.departure ?? stop.arrival ?? "");
    const [lastM, lastT] = points[points.length - 1];
    // A stop out of order (a line that bends back on itself) would make time run backwards.
    if (Number.isFinite(t) && current.stopAlongM[i] > lastM && t >= lastT) points.push([current.stopAlongM[i], t]);
  });
  points.push([Math.max(current.lengthM, points[points.length - 1][0]), Date.parse(leg.endTime)]);
  for (let i = 1; i < points.length; i++) {
    const [m1, t1] = points[i];
    if (alongM <= m1) {
      const [m0, t0] = points[i - 1];
      return m1 > m0 ? t0 + ((t1 - t0) * (Math.max(alongM, m0) - m0)) / (m1 - m0) : t1;
    }
  }
  return Date.parse(leg.endTime);
}

/**
 * When the train being ridden reaches the station to get off at. With a fresh fix,
 * from where the train is on the line and the stop times still ahead, so an earlier
 * or a later train than planned shows as such. Otherwise from the timetable.
 */
function trainArrivalMs(track: Track, index: number, progress: Progress | null, nowMs: number, gps: Gps): number {
  const current = track.legs[index];
  const endMs = Date.parse(current.leg.endTime);
  const onIt = progress?.legIndex === index && (progress.alongM > STATION_LENGTH_M || nowMs >= Date.parse(current.leg.startTime));
  if (!gps.fresh || !progress || !onIt) return Math.max(nowMs, endMs);
  return nowMs + Math.max(0, endMs - plannedAtMs(current, progress.alongM));
}

/** The leg the timetable says the rider is on. */
function legAtTime(track: Track, nowMs: number): number {
  const i = track.legs.findIndex((t) => nowMs < Date.parse(t.leg.endTime));
  return i === -1 ? track.legs.length - 1 : i;
}

/** `trainEndMs` is the known arrival of the train actually boarded, including in a tunnel. */
export function tripMoment(track: Track, progress: Progress | null, nowMs: number, gps: Gps, trainEndMs?: number): Moment {
  const byTime = legAtTime(track, nowMs);
  // Progress only moves forward, so without a fresh fix the timetable can move it on, never back.
  // Nor off a train: inside one the fix is often poor, and a late train is still being ridden
  // after its planned arrival, until a fix puts the rider on the leg after it.
  const onTrain = progress !== null && track.legs[progress.legIndex].leg.mode === "TRANSIT";
  const index = progress && (gps.fresh || onTrain) ? progress.legIndex : Math.max(progress?.legIndex ?? 0, byTime);
  const along = progress && gps.fresh && progress.legIndex === index ? progress : null;
  const current = track.legs[index];
  const leg = current.leg;

  if (leg.mode !== "TRANSIT") {
    const next = track.legs[index + 1]?.leg;
    if (next?.mode !== "TRANSIT") return { kind: "riding" };
    const startMs = Date.parse(next.startTime);
    // At the station by a fresh fix, waiting however late: the next train to the same station is
    // the one to take (lib/trip-trains.ts, rolledOnTrain). Without one, the timetable decides.
    if (along) return along.remainingLegM < BOARDING_M ? { kind: "waiting", leg: next, startMs } : { kind: "riding" };
    return nowMs >= Date.parse(leg.endTime) && nowMs < startMs ? { kind: "waiting", leg: next, startMs } : { kind: "riding" };
  }

  const startMs = Date.parse(leg.startTime);
  const endMs = trainEndMs ?? Date.parse(leg.endTime);
  // A late train: standing at the boarding station, the rider is still waiting for it. On the
  // platform itself, still waiting however late: only moving off puts the rider on a train.
  const standing = along !== null && along.alongM <= STATION_LENGTH_M && (gps.speedMps ?? 0) < STANDING_MPS;
  const onPlatform = along !== null && along.alongM <= AT_STOP_M && (gps.speedMps ?? 0) < ON_TRAIN_MPS;
  const waiting = along
    ? onPlatform || standing || (along.alongM <= STATION_LENGTH_M && nowMs < startMs && (gps.speedMps ?? 0) <= ON_TRAIN_MPS)
    : nowMs < startMs;
  if (trainEndMs === undefined && waiting) {
    return { kind: "waiting", leg, startMs };
  }

  // With a fresh fix, where the train is decides, so an earlier or later train counts right; otherwise the timetable.
  const stops = leg.stops ?? [];
  const stopMs = (i: number) => Date.parse(stops[i].departure ?? stops[i].arrival ?? "");
  const passed = along
    ? current.stopAlongM.filter((m) => m < along.alongM - PAST_STOP_M).length
    : trainEndMs === undefined
      ? stops.filter((_, i) => stopMs(i) <= nowMs).length
      : 0;
  // Another train's intermediate stop times are unknown; only position can count its stops.
  const stopsKnown = stops.length > 0 && (along !== null || trainEndMs === undefined);
  const arrivalMs = trainEndMs ?? trainArrivalMs(track, index, progress, nowMs, gps);
  // Getting off, only where a firm fix puts the rider: past the last stop before the station, or,
  // with no stop list, near it by where the train is. Never by the timetable alone.
  const located = along !== null && gps.firm === true;
  if (located) {
    const remainingM = current.lengthM - along.alongM;
    const between = stopsKnown ? passed >= stops.length : remainingM <= GET_OFF_WITHIN_M || nowMs >= arrivalMs - GET_OFF_BEFORE_MS;
    if (between) return { kind: "get-off", leg, here: remainingM <= STATION_LENGTH_M / 2 };
  }
  return {
    kind: "on-train",
    leg,
    // Counted only where a firm fix puts the train: by the timetable, a later train is told the wrong stop (roadmap, 2026-12-16).
    stopsLeft: stopsKnown && located ? stops.length - passed + 1 : null,
    minutes: Math.max(1, Math.ceil((arrivalMs - nowMs) / 60_000)),
    arrivalMs,
    located,
  };
}

export type Countdown =
  | { kind: "to-station"; minutes: number; line: Leg; missed: boolean }
  | { kind: "to-destination"; minutes: number }
  | { kind: "departure"; minutes: number }
  | { kind: "get-off"; minutes: number };

/** Time left on the leg being ridden, at its planned pace. */
function legTimeLeftMs(current: TrackLeg, progress: Progress): number {
  const secPerM = current.lengthM > 0 ? current.leg.durationSec / current.lengthM : 0;
  return progress.remainingLegM * secPerM * 1000;
}

/** Minutes to the next thing that matters: the station, the destination, the departure or getting off. */
export function nextCountdown(track: Track, progress: Progress, nowMs: number, gps: Gps = NO_FIX): Countdown {
  const minutes = (ms: number) => Math.max(0, Math.ceil(ms / 60_000));
  const current = track.legs[progress.legIndex];
  if (current.leg.mode === "TRANSIT") {
    return waitingForTrain(current.leg, progress, nowMs)
      ? { kind: "departure", minutes: minutes(Date.parse(current.leg.startTime) - nowMs) }
      : { kind: "get-off", minutes: minutes(trainArrivalMs(track, progress.legIndex, progress, nowMs, gps) - nowMs) };
  }
  const next = track.legs[progress.legIndex + 1]?.leg;
  if (next?.mode === "TRANSIT" && progress.remainingLegM < BOARDING_M && nowMs < Date.parse(next.startTime)) {
    return { kind: "departure", minutes: minutes(Date.parse(next.startTime) - nowMs) };
  }
  let t = nowMs + legTimeLeftMs(current, progress);
  for (const { leg } of track.legs.slice(progress.legIndex + 1)) {
    if (leg.mode === "TRANSIT") {
      return { kind: "to-station", minutes: minutes(t - nowMs), line: leg, missed: t > Date.parse(leg.startTime) + MISSED_AFTER_MS };
    }
    t += leg.durationSec * 1000;
  }
  return { kind: "to-destination", minutes: minutes(t - nowMs) };
}

/**
 * The train leg the rider stayed on past the station to get off at, or null: a firm fix at train
 * speed more than 500 m from that station, the train's line behind it (at the end of the leg, or
 * already on the leg after it).
 */
export function stayedOn(track: Track, progress: Progress, position: LonLat, gps: Gps): number | null {
  if (!gps.firm || (gps.speedMps ?? 0) <= ON_TRAIN_MPS) return null;
  const onTrain = track.legs[progress.legIndex].leg.mode === "TRANSIT";
  const index = onTrain ? progress.legIndex : progress.legIndex - 1;
  const train = track.legs[index];
  if (train?.leg.mode !== "TRANSIT") return null;
  if (onTrain && progress.remainingLegM > AT_STOP_M) return null;
  return distanceM(position, [train.leg.to.lon, train.leg.to.lat]) > STAYED_ON_M ? index : null;
}

/**
 * The train leg the rider is on another train than, or null (roadmap, 2026-12-16: option A of item
 * 11): a firm fix at train speed more than 300 m from its line, beyond the fix's accuracy, once out of
 * the boarding station and not near the station to get off at. Lines that share the track can't be
 * told apart there; after they split, the other one soon leaves ours by that much.
 */
export function onAnotherTrain(track: Track, progress: Progress, position: LonLat, gps: Gps, accuracyM?: number | null): number | null {
  if (!gps.firm || (gps.speedMps ?? 0) <= ON_TRAIN_MPS) return null;
  const { leg } = track.legs[progress.legIndex];
  if (leg.mode !== "TRANSIT") return null;
  if (distanceM(position, [leg.from.lon, leg.from.lat]) <= STATION_LENGTH_M) return null;
  if (distanceM(position, [leg.to.lon, leg.to.lat]) <= STAYED_ON_M) return null;
  return surelyOffM(progress.offRouteM, accuracyM) > OTHER_LINE_M ? progress.legIndex : null;
}

/** Off the route by more than 60 m for this long, or by more than 150 m for 5 s (a clear wrong turn), before a new route is fetched. */
const REROUTE_AFTER_MS = 15_000;
export const FAR_OFF_ROUTE_M = 150;
const FAR_REROUTE_AFTER_MS = 5_000;
/** At most one new route every 30 s: each one is a Transitous /plan call, within the plan's daily limit. */
const REROUTE_GAP_MS = 30_000;

export interface Reroutes {
  /** When the last one was fetched, in ms since the epoch. */
  lastAt: number;
  inFlight: boolean;
  /** Our server's daily limit of routes is used up: no new route until tomorrow. */
  noneLeft: boolean;
}

/** How far off the route a fix surely is: an imprecise one only by what lies beyond its error. */
export function surelyOffM(offRouteM: number, accuracyM?: number | null): number {
  return accuracyM != null && accuracyM > PRECISE_FIX_M ? offRouteM - accuracyM : offRouteM;
}

/**
 * Since when the rider has been off the route by more than `beyondM`, after one more fix. Only bike
 * and push legs count: a train has no route to leave, and at train speed the rider is on one
 * even if the bike leg before it never ended. An imprecise fix counts only when it is off
 * by more than its error (in a station, say, where fixes are poor); otherwise it changes nothing.
 */
export function offRouteSince(
  since: number | null,
  track: Track,
  progress: Progress,
  nowMs: number,
  fix: { accuracyM?: number | null; speedMps?: number | null } = {},
  beyondM = OFF_ROUTE_M,
): number | null {
  if (track.legs[progress.legIndex].leg.mode === "TRANSIT" || (fix.speedMps ?? 0) > ON_TRAIN_MPS) return null;
  const off = surelyOffM(progress.offRouteM, fix.accuracyM) > beyondM;
  if (off) return since ?? nowMs;
  return fix.accuracyM != null && fix.accuracyM > PRECISE_FIX_M ? since : null;
}

/** Since when the rider has been off the route by more than 60 m, and by more than 150 m. */
export interface OffRoute {
  since: number | null;
  farSince: number | null;
}

export const ON_ROUTE: OffRoute = { since: null, farSince: null };

/** Both off-route times after one more fix. */
export function offRouteAfter(
  off: OffRoute,
  track: Track,
  progress: Progress,
  nowMs: number,
  fix: { accuracyM?: number | null; speedMps?: number | null } = {},
): OffRoute {
  return {
    since: offRouteSince(off.since, track, progress, nowMs, fix),
    farSince: offRouteSince(off.farSince, track, progress, nowMs, fix, FAR_OFF_ROUTE_M),
  };
}

/** Whether a new route may be fetched now. A tap on New route skips the 30 s wait, never the day's limit. */
export function mayReroute(r: Reroutes, nowMs: number, asked = false): boolean {
  return !r.inFlight && !r.noneLeft && (asked || nowMs - r.lastAt >= REROUTE_GAP_MS);
}

/** The small line of the banner off the route: a new route on its way, or why none comes. */
export function offRouteText(r: Pick<Reroutes, "noneLeft">, failed = false): string {
  if (r.noneLeft) return "No new routes available today";
  return failed ? "Couldn't find a new route" : "Finding a new route…";
}

/** Off the route long enough, and allowed: fetch a new route from here. */
export function rerouteDue(off: OffRoute, r: Reroutes, nowMs: number): boolean {
  const long = off.since !== null && nowMs - off.since >= REROUTE_AFTER_MS;
  const far = off.farSince !== null && nowMs - off.farSince >= FAR_REROUTE_AFTER_MS;
  return (long || far) && mayReroute(r, nowMs);
}

/**
 * The rider off the route on a bike or push leg: where the route goes on is the end of this leg,
 * so what is left of it is the straight line from here to there, at the leg's pace, and no
 * manoeuvre. Projecting onto the route would snap to its nearest point, often its very end
 * ("0 m · Arrive at …" while far from it).
 */
export function offRouteProgress(track: Track, progress: Progress, position: LonLat): Progress {
  const end = track.legs[progress.legIndex].leg.geometry.at(-1);
  return {
    legIndex: progress.legIndex,
    alongM: progress.alongM,
    remainingLegM: end ? distanceM(position, end) : progress.remainingLegM,
    offRouteM: progress.offRouteM,
    point: progress.point,
  };
}

/**
 * The live arrival against the one planned at Start: "−2 min" a minute or more early, "+3 min" a
 * minute or more late, in whole minutes; null on time.
 */
export function arrivalDelta(atMs: number, plannedMs: number): { kind: "early" | "late"; text: string } | null {
  const min = Math.trunc((atMs - plannedMs) / 60_000);
  if (min >= 1) return { kind: "late", text: `+${min} min` };
  if (min <= -1) return { kind: "early", text: `−${-min} min` };
  return null;
}

export interface Arrival {
  /** Expected arrival at the destination, in ms since the epoch. */
  atMs: number;
  /** Whole minutes later than planned; 0 when on time or early. */
  delayMin: number;
  /** The first train the rider will probably miss at the current pace. */
  missed?: Leg;
  /** When the rider gets to that train's station, in ms since the epoch. */
  missedReachMs?: number;
}

/**
 * When the rider will arrive, from where they are now. Bike and push legs use
 * the planned pace for the distance left. The train being ridden goes by where it
 * is on the line when the fix is fresh; later trains keep their timetable (live
 * delays would cost a Transitous call). `trainEndMs`: another train than planned,
 * boarded, or waited for at the end of the bike leg to it, arrives then. Runs on the device only.
 */
export function estimateArrival(track: Track, progress: Progress, nowMs: number, gps: Gps = NO_FIX, trainEndMs?: number): Arrival {
  const legs = track.legs;
  const current = legs[progress.legIndex];
  let t: number;
  if (current.leg.mode === "TRANSIT") {
    // Another train than planned, boarded or awaited (lib/trip-trains.ts): its own arrival.
    t = trainEndMs !== undefined ? Math.max(nowMs, trainEndMs) : trainArrivalMs(track, progress.legIndex, progress, nowMs, gps);
  } else {
    t = nowMs + legTimeLeftMs(current, progress);
  }
  let missed: Leg | undefined;
  let missedReachMs: number | undefined;
  // Waiting at the end of the bike leg for another train than planned: its arrival instead.
  let instead = current.leg.mode === "TRANSIT" ? undefined : trainEndMs;
  for (const { leg } of legs.slice(progress.legIndex + 1)) {
    if (leg.mode === "TRANSIT" && instead !== undefined) {
      t = Math.max(t, instead);
      instead = undefined;
    } else if (leg.mode === "TRANSIT") {
      const start = Date.parse(leg.startTime);
      const end = Date.parse(leg.endTime);
      if (t > start + MISSED_AFTER_MS) {
        if (!missed) {
          missed = leg;
          missedReachMs = t;
        }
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
  return { atMs: t, delayMin: Math.max(0, Math.floor((t - planned) / 60_000)), missed, ...(missed ? { missedReachMs } : {}) };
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
  KEEP_LEFT: { verb: "Keep left onto", arrow: "↖" },
  KEEP_RIGHT: { verb: "Keep right onto", arrow: "↗" },
  CIRCLE_CLOCKWISE: { verb: "At the roundabout, take", arrow: "↻" },
  CIRCLE_COUNTERCLOCKWISE: { verb: "At the roundabout, take", arrow: "↺" },
};

export function stepText(step: Step): { arrow: string; text: string } {
  if (step.direction === "STAIRS") return { arrow: "⚠", text: "Stairs ahead: push or carry your bike" };
  if (step.direction === "ELEVATOR") return { arrow: "🛗", text: "Elevator ahead" };
  const turn = TURN[step.direction] ?? TURN.CONTINUE;
  if (step.exit && step.direction.startsWith("CIRCLE_")) {
    const exit = `At the roundabout, take exit ${step.exit}`;
    return { arrow: turn.arrow, text: step.unnamed || !step.streetName ? exit : `${exit} onto ${step.streetName}` };
  }
  if (step.unnamed) return { arrow: turn.arrow, text: step.direction === "DEPART" ? "Head off" : turn.verb.replace(/ onto$/, "") };
  return { arrow: turn.arrow, text: `${turn.verb} ${step.streetName || "the path"}` };
}
