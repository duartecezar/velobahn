// Other trains to the same get-off station: in an opened train leg, the next departures of any
// S-Bahn, U-Bahn or regional line from the same station that stop where the rider gets off,
// with no change of train. One BVG journey search (v6.bvg.transport.rest, /journeys with
// transfers=0) through our server, only when the leg is opened. This file is the part without
// network: which legs, reading the BVG's answer, and the two-minute cache on the phone.

import type { Leg, OtherTrain } from "./contract";
import { platformOf, PLATFORM_MODES } from "./platform";
import { bvgProduct, lineKey } from "./train-status";

/** How many other trains to show. */
export const OTHER_TRAINS_SHOWN = 4;
/** How long an answer is kept on the phone: closing and opening the leg asks nothing new. */
export const OTHER_TRAINS_TTL_MS = 2 * 60_000;
/**
 * Look a little before the planned train too, as the "Next" list does: the rider may be early.
 * During a trip, 5 min before now or the planned train, whichever is earlier: an S8 leaving 6 min
 * before our S9, boarded by a rider already at the station, is in the list. Asked again while the
 * rider lets trains go, 5 min before now.
 */
export const OTHER_TRAINS_FROM_MS = 5 * 60_000;
/** The BVG's products asked for: S-Bahn, U-Bahn and regional trains, never trams, buses or ICEs. */
export const OTHER_TRAIN_PRODUCTS = ["suburban", "subway", "regional"];

const MODES: Record<string, string> = { suburban: "SUBURBAN", subway: "SUBWAY", regional: "REGIONAL_RAIL" };
/** A train that left this long ago is no longer shown. */
const GONE_AFTER_MS = 30_000;

/** A train leg worth asking about: an S-Bahn, U-Bahn or regional train, not cancelled. */
export function wantsOtherTrains(leg: Leg): boolean {
  return leg.mode === "TRANSIT" && !leg.cancelled && PLATFORM_MODES.has(leg.transitMode ?? "") && bvgProduct(leg.transitMode) !== null;
}

/** One leg's question, wherever it appears: from where, to where, the line and when. */
export function otherTrainsKey(leg: Leg): string {
  return `${leg.from.stopId ?? leg.from.name}>${leg.to.stopId ?? leg.to.name}:${leg.lineName ?? ""}@${leg.scheduledStartTime ?? leg.startTime}`;
}

/** The parts of a BVG journey (/journeys) read here. */
export interface BvgJourney {
  legs?: {
    walking?: boolean;
    line?: { name?: string | null; product?: string | null } | null;
    direction?: string | null;
    departure?: string | null;
    plannedDeparture?: string | null;
    arrival?: string | null;
    plannedArrival?: string | null;
    departurePlatform?: string | null;
    plannedDeparturePlatform?: string | null;
    cancelled?: boolean;
  }[];
}

/** One departure, shared by the parsed list and later trip refreshes. */
export const otherTrainKey = (t: OtherTrain) => `${lineKey(t.line)}@${Date.parse(t.scheduledTime)}`;

/** The first to arrive, then the first to leave; an unknown arrival comes last. */
export function compareOtherTrains(a: OtherTrain, b: OtherTrain): number {
  const arrival = (t: OtherTrain) => (t.arrival ? Date.parse(t.arrival) : Infinity);
  return arrival(a) - arrival(b) || Date.parse(a.time) - Date.parse(b.time);
}

/**
 * The BVG's journeys as trains: one train each, the whole way with no change and no walk, of an
 * S-Bahn, U-Bahn or regional line, our own line included (trip mode takes any of them). Sorted
 * by arrival, then by departure; the same train once.
 */
export function otherTrainsOf(journeys: BvgJourney[]): OtherTrain[] {
  const trains = new Map<string, OtherTrain>();
  for (const journey of journeys) {
    const legs = journey.legs ?? [];
    if (legs.length !== 1 || legs[0].walking) continue;
    const [ride] = legs;
    const line = ride.line?.name?.trim();
    const mode = MODES[ride.line?.product ?? ""];
    const plannedDeparture = ride.plannedDeparture ?? ride.departure;
    if (!line || !mode || !plannedDeparture || !Number.isFinite(Date.parse(plannedDeparture))) continue;
    const cancelled = ride.cancelled === true;
    const platform = platformOf(ride.departurePlatform, ride.plannedDeparturePlatform);
    const arrival = cancelled ? undefined : (ride.arrival ?? ride.plannedArrival ?? undefined);
    const train: OtherTrain = {
      line,
      mode,
      ...(ride.direction ? { headsign: ride.direction } : {}),
      time: cancelled ? plannedDeparture : (ride.departure ?? plannedDeparture),
      scheduledTime: plannedDeparture,
      ...(arrival && Number.isFinite(Date.parse(arrival)) ? { arrival } : {}),
      ...(platform ? { track: platform.track } : {}),
      ...(platform?.was ? { scheduledTrack: platform.was } : {}),
      cancelled,
    };
    trains.set(otherTrainKey(train), train);
  }
  // A cancelled train arrives nowhere: after the others.
  return [...trains.values()].sort(compareOtherTrains);
}

/**
 * The other trains an opened leg shows: still to come at `nowMs`, and not of its own line,
 * whose next trains are in the "Next" list just above. At most `OTHER_TRAINS_SHOWN`.
 */
export function otherTrainsShown(trains: OtherTrain[], nowMs: number, ownLine?: string): OtherTrain[] {
  return trains
    .filter((t) => Date.parse(t.time) >= nowMs - GONE_AFTER_MS && !(ownLine && lineKey(t.line) === lineKey(ownLine)))
    .slice(0, OTHER_TRAINS_SHOWN);
}

/**
 * Asks `ask` about a leg once per two minutes: a second call for the same leg, while the
 * first is still on its way or after it answered, gets the same answer. An empty answer (the BVG
 * failed or was slow) isn't kept, so the next call asks again. `fromMs` is the trip's question,
 * from its own time, kept apart from the planner's. Never rejects.
 */
export function otherTrainsAsker(ask: (leg: Leg, fromMs?: number) => Promise<OtherTrain[]>, now: () => number = Date.now) {
  const answers = new Map<string, { atMs: number; answer: Promise<OtherTrain[]> }>();
  return (leg: Leg, fromMs?: number): Promise<OtherTrain[]> => {
    const key = `${otherTrainsKey(leg)}${fromMs === undefined ? "" : "~trip"}`;
    const known = answers.get(key);
    if (known && now() - known.atMs < OTHER_TRAINS_TTL_MS) return known.answer;
    const answer = ask(leg, fromMs).catch((): OtherTrain[] => []);
    const entry = { atMs: now(), answer };
    answers.set(key, entry);
    void answer.then((trains) => {
      if (trains.length === 0 && answers.get(key) === entry) answers.delete(key);
    });
    return answer;
  };
}
