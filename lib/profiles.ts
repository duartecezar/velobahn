// The three route profiles, side by side (docs/decisions.md P3). Fastest wins among the
// earliest arrivals; Least cycling and Most cycling ride the least and the most within a
// few minutes of it. Least cycling has its own /plan call with short rides to
// and from the trains (lib/server/transitous.ts), because one search doesn't always find it.
// This file is the part without network: picking the three, and saying how each differs.

import type { Itinerary, Leg, PlanResponse } from "./contract";
import { cumulativeDistances, distanceM } from "./geo";

export type Profile = "fastest" | "least" | "most";

export const PROFILES: { id: Profile; label: string }[] = [
  { id: "fastest", label: "Fastest" },
  { id: "least", label: "Least cycling" },
  { id: "most", label: "Most cycling" },
];

/** Least cycling must ride at least this much less than Fastest, and arrive at most this much later. */
export const LEAST_SAVES_SEC = 3 * 60;
export const LEAST_LATER_SEC = 15 * 60;
/** Most cycling must ride at least this much more than Fastest, and arrive at most this much later. */
export const MOST_RIDES_SEC = 3 * 60;
export const MOST_LATER_SEC = 10 * 60;
/** A ride all the way longer than this shows only as Most cycling, as before the profiles (Transitous' own default). */
export const DIRECT_SHOWN_SEC = 30 * 60;
/** Arriving this close to the first arrival is a tie for Fastest, settled by transfers, cycling and the kind of train. */
export const FASTEST_TIE_SEC = 2 * 60;
/** When the ride all the way is Fastest, at most this many other train options follow it. */
export const TRAINS_UNDER_BIKE = 3;
/** Other train options may arrive at most this much later than the fastest ride all the way. */
export const TRAINS_UNDER_BIKE_LATER_SEC = 20 * 60;
/** A short hop: trains covering under 2 km in all (owner, 2026-11-28), or one of 3 stops or fewer that riding does as fast (2026-12-16). */
export const SHORT_HOP_M = 2000;
export const SHORT_HOP_STOPS = 3;
/** A short hop goes when another option, not a short hop, arrives at most this much after it. */
export const SHORT_HOP_LATER_SEC = 5 * 60;
/** A new route during a trip rides all the way when that arrives at most this much after the train option. */
export const REROUTE_RIDE_LATER_SEC = 2 * 60;

/** How a profile's option differs from Fastest. "later" is arriving later, or leaving earlier when arriving by a time. */
export interface VsFastest {
  cyclingSec: number;
  laterSec: number;
  transfers: number;
  arriveBy: boolean;
}

/** Riding time: the bike legs, without pushing the bike at transfers. */
export function cyclingSec(it: Itinerary): number {
  return it.legs.filter((l) => l.mode === "BIKE").reduce((sum, l) => sum + l.durationSec, 0);
}

const hasTransit = (it: Itinerary) => it.legs.some((l) => l.mode === "TRANSIT");

/** Riding between two stops is reckoned this much longer than the straight line. */
export const RIDE_DETOUR = 1.3;
/** Pushing from the street to a platform, when a ride replaces a hop to the next train. */
export const TO_PLATFORM_SEC = 2 * 60;
/** The speed when an option's bike legs don't say theirs: 13.3 km/h (lib/settings.ts). */
const FALLBACK_MPS = 13.3 / 3.6;

const legLengthM = (l: Leg): number | null =>
  l.distanceM ?? ((l.geometry?.length ?? 0) >= 2 ? cumulativeDistances(l.geometry).at(-1)! : null);

/** The option's own riding speed, from its bike legs; 13.3 km/h when they don't say. */
function rideMps(it: Itinerary): number {
  const bikes = it.legs.filter((l) => l.mode === "BIKE" && l.durationSec > 0);
  const metres = bikes.reduce((sum, l) => sum + (l.distanceM ?? 0), 0);
  const seconds = bikes.reduce((sum, l) => sum + l.durationSec, 0);
  return bikes.length > 0 && bikes.every((l) => l.distanceM) ? metres / seconds : FALLBACK_MPS;
}

/** A tram or bus of 3 stops or fewer stays only when it arrives at least this much before riding there (owner, 2026-12-29). */
export const STREET_HOP_SAVES_SEC = 5 * 60;
/** Trams and buses: the hops the 5-minute rule is for. */
const STREET_MODES = new Set(["TRAM", "BUS"]);

/**
 * Whether train leg `i` is 3 stops or fewer that riding does as well (owner, 2026-12-04, 12-16 and
 * 12-29). Timed from where the rider reached its stop: the end of the leg before it, pushing to the
 * stop not counted as riding, so the minutes spent walking to a tram stop count against the tram.
 * Before another train: riding to that train's stop (×1.3, plus 2 min to its platform) before it
 * leaves. As the last train: an S-Bahn, U-Bahn or regional train when riding its length is as fast;
 * a tram or bus unless it arrives at least 5 minutes before riding there (×1.3) would. Each train
 * goes one stop further than the stops it passes; a train whose stops the feed doesn't list never counts.
 */
function needlessHop(it: Itinerary, i: number, mps: number): boolean {
  const hop = it.legs[i];
  if (hop.mode !== "TRANSIT" || !hop.stops || hop.stops.length + 1 > SHORT_HOP_STOPS) return false;
  let before = i - 1;
  while (before >= 0 && it.legs[before].mode === "WALK") before--;
  const reached = Date.parse(before >= 0 ? it.legs[before].endTime : it.startTime);
  const at = before >= 0 ? it.legs[before].to : it.legs[0].from;
  const from: [number, number] = [at.lon, at.lat];
  const next = it.legs.slice(i + 1).find((l) => l.mode === "TRANSIT");
  if (next) {
    const metres = distanceM(from, [next.from.lon, next.from.lat]) * RIDE_DETOUR;
    return metres / mps + TO_PLATFORM_SEC <= (Date.parse(next.startTime) - reached) / 1000;
  }
  if (hop.transitMode && STREET_MODES.has(hop.transitMode)) {
    const metres = distanceM(from, [hop.to.lon, hop.to.lat]) * RIDE_DETOUR;
    return reached + (metres / mps) * 1000 - Date.parse(hop.endTime) < STREET_HOP_SAVES_SEC * 1000;
  }
  const metres = legLengthM(hop);
  return metres !== null && metres / mps <= (Date.parse(hop.endTime) - reached) / 1000;
}

/**
 * Whether the trains of an option are a short hop: under 2 km all together, or one train of 3 stops
 * or fewer that riding does as fast (needlessHop). What the feed doesn't say (no line drawn, no stops
 * listed) doesn't make a hop short.
 */
export function isShortHop(it: Itinerary): boolean {
  const trains = it.legs.filter((l) => l.mode === "TRANSIT");
  if (trains.length === 0) return false;
  const lengths = trains.map(legLengthM);
  const short = lengths.every((m) => m !== null) && lengths.reduce((sum: number, m) => sum + m!, 0) < SHORT_HOP_M;
  const mps = rideMps(it);
  return short || it.legs.some((_, i) => needlessHop(it, i, mps));
}

/**
 * The options without the short hops that another option, not a short hop and not cancelled,
 * arrives within 5 minutes of (with `arriveBy`, leaves at most 5 minutes before): riding there,
 * or a real train ride, is as good. The other short hops stay, to be shown last.
 */
export function withoutShortHops(options: Itinerary[], arriveBy: boolean, others: Itinerary[] = options): Itinerary[] {
  const solid = others.filter((o) => !isShortHop(o) && !cancelled(o));
  return options.filter((it) => !isShortHop(it) || !solid.some((o) => laterSec(o, it, arriveBy) <= SHORT_HOP_LATER_SEC));
}

/**
 * The new route to take during a trip, from one /plan answer: never cancelled, never a short hop
 * another option comes close to, and the ride all the way when it arrives at most 2 minutes after
 * the earliest train option (so never a train arriving after it). Null when nothing is left.
 */
export function rerouteOption(options: Itinerary[]): Itinerary | null {
  const usable = withoutShortHops(
    options.filter((it) => !cancelled(it)),
    false,
  );
  const byArrival = (a: Itinerary, b: Itinerary) => Date.parse(a.endTime) - Date.parse(b.endTime);
  const ride = usable.filter((it) => !hasTransit(it)).sort(byArrival)[0];
  // A short hop that stayed is still the last choice.
  const trains = usable.filter(hasTransit).sort((a, b) => Number(isShortHop(a)) - Number(isShortHop(b)) || byArrival(a, b));
  const train = trains[0];
  if (!ride || !train) return ride ?? train ?? null;
  return laterSec(ride, train, false) <= REROUTE_RIDE_LATER_SEC ? ride : train;
}
/** The S-Bahn and regional trains take bikes better than the U-Bahn: 1 for an option with a U-Bahn in it. */
const subway = (it: Itinerary) => (it.legs.some((l) => l.transitMode === "SUBWAY") ? 1 : 0);
const cancelled = (it: Itinerary) => it.legs.some((l) => l.cancelled);

/** How much worse an option's timing is than another's: arriving later, or (arriving by a time) leaving earlier. */
function laterSec(it: Itinerary, than: Itinerary, arriveBy: boolean): number {
  const ms = arriveBy ? Date.parse(than.startTime) - Date.parse(it.startTime) : Date.parse(it.endTime) - Date.parse(than.endTime);
  return Math.round(ms / 1000);
}

/** The trains, times and stops that identify an option across both searches. */
function optionKey(it: Itinerary): string {
  return [
    it.startTime,
    it.endTime,
    ...it.legs.map((l) => (l.mode === "TRANSIT" ? `${l.lineName}@${l.startTime}:${l.from.name}>${l.to.name}` : l.mode)),
  ].join("|");
}

/** The same trains at the same times from the same stops: one option found by both calls. */
export function sameOption(a: Itinerary, b: Itinerary): boolean {
  return optionKey(a) === optionKey(b);
}

/** Keep the first copy, so the main search takes precedence over the Least cycling search. */
function uniqueOptions(options: Itinerary[]): Itinerary[] {
  const seen = new Set<string>();
  return options.filter((it) => {
    const key = optionKey(it);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What is shown, in the order of cardOrder. */
export interface Ranked {
  itineraries: Itinerary[];
  /** How many of them carry a profile. */
  profiled: number;
}

/**
 * The three profiles from the main search (`found`, with the ride all the way among them) and
 * the Least cycling call (`least`, null when it failed). Fastest is the earliest arrival (with
 * `arriveBy`, the latest departure); options within 2 minutes of it tie, and the tie goes to
 * fewer transfers, then less cycling, then S-Bahn or regional train before U-Bahn.
 * Least and Most cycling are the options, among those close enough in time, that ride the
 * least and the most; each shows as its own card when it rides at least 3 minutes less or
 * more, and as a second label on Fastest when Fastest itself rides the least or the most.
 * A cancelled option is never a profile. When the ride all the way is Fastest, up to three
 * train options arriving at most 20 minutes later follow it, by arrival; when neither search
 * found one, from `bikesUnknown` (PlanResponse.bikesUnknown), marked so, and never a profile.
 * A train option arriving after the ride all the way is never Fastest. Short hops (isShortHop)
 * go when another option arrives within 5 minutes of them; the others are never a profile, unless
 * every option is one. Every card but Fastest's says how it differs from it; the order is cardOrder's.
 */
export function rankProfiles(found: Itinerary[], least: Itinerary[] | null, arriveBy: boolean, bikesUnknown: Itinerary[] = []): Ranked {
  // The server searched without the bike condition by what it found, short hops and all.
  const unflagged = wantsBikesUnknown(found, least);
  const everything = [...found, ...(least ?? [])];
  found = withoutShortHops(uniqueOptions(found), arriveBy, everything);
  least = least && withoutShortHops(least, arriveBy, everything);
  bikesUnknown = withoutShortHops(bikesUnknown, arriveBy, [...everything, ...bikesUnknown]);
  const available = uniqueOptions([...found, ...(least ?? [])]);
  // A short hop left is only a profile when there is nothing else.
  const hopsOnly = available.every((it) => cancelled(it) || isShortHop(it));
  const eligible = (it: Itinerary) => !cancelled(it) && (hopsOnly || !isShortHop(it));
  const hopsLast = (a: Itinerary, b: Itinerary) => Number(isShortHop(a)) - Number(isShortHop(b));
  // Filtering may remove the main search's only option in favour of one from Least cycling.
  const main = found.filter(eligible);
  const usable = main.length > 0 ? main : available.filter(eligible);
  const sooner = (a: Itinerary, b: Itinerary) => {
    const timing = laterSec(a, b, arriveBy) || a.durationSec - b.durationSec || a.transfers - b.transfers;
    // Exact ties must not depend on the order the searches returned their options.
    return timing || optionOrder(a, b);
  };
  const earliest = [...usable].sort(sooner)[0];
  if (!earliest) return { itineraries: found, profiled: 0 };
  // A train arriving after the ride all the way never beats it, tie or not.
  const ride = usable.filter((it) => !hasTransit(it)).sort(sooner)[0];
  const fastest = usable
    .filter((it) => laterSec(it, earliest, arriveBy) <= FASTEST_TIE_SEC && !(ride && laterSec(it, ride, arriveBy) > 0))
    .sort((a, b) => a.transfers - b.transfers || cyclingSec(a) - cyclingSec(b) || subway(a) - subway(b) || sooner(a, b))[0];

  // Least cycling looks at both calls; an option found by both counts once, as the main search's.
  // Each label goes on a route of its own (owner, 2026-12-29): never the same lines from the same
  // stops as a card already labelled, at another time.
  const pool = available.filter(eligible);
  const within = (maxLater: number, taken: Itinerary[]) =>
    pool.filter((it) => laterSec(it, fastest, arriveBy) <= maxLater && !taken.some((t) => sameRoute(t, it)));
  const fewest = within(LEAST_LATER_SEC, [fastest])
    .filter(hasTransit)
    .sort((a, b) => cyclingSec(a) - cyclingSec(b) || sooner(a, b))[0];
  const leastCard = fewest && cyclingSec(fastest) - cyclingSec(fewest) >= LEAST_SAVES_SEC ? fewest : undefined;
  // Fastest riding the most: Most cycling goes to the option riding the most after it, when there is one.
  const fastestMost = within(MOST_LATER_SEC, []).every((it) => cyclingSec(it) <= cyclingSec(fastest));
  const next = within(MOST_LATER_SEC, leastCard ? [fastest, leastCard] : [fastest]).sort((a, b) => cyclingSec(b) - cyclingSec(a) || sooner(a, b))[0];
  // Riding the most of what is left still means riding more than the option riding the least.
  const floor = Math.min(...[...within(MOST_LATER_SEC, []), ...(leastCard ? [leastCard] : [])].map(cyclingSec));
  const most =
    next && (fastestMost ? cyclingSec(next) > floor : cyclingSec(next) - cyclingSec(fastest) >= MOST_RIDES_SEC) ? next : undefined;

  const labels = new Map<Itinerary, Profile[]>([[fastest, ["fastest"]]]);
  if (leastCard) labels.set(leastCard, ["least"]);
  if (most) labels.set(most, ["most"]);
  // A second label on Fastest only when no other route can carry it: Fastest rides the least (or
  // the most) and there is another option to tell it from. Never both: then it is just Fastest.
  const near = within(LEAST_LATER_SEC, [fastest]);
  const fastestLeast = !leastCard && near.length > 0 && near.every((it) => cyclingSec(it) > cyclingSec(fastest));
  const fastestMostToo = !most && fastestMost && near.length > 0 && near.some((it) => cyclingSec(it) < cyclingSec(fastest));
  if (fastestLeast !== fastestMostToo) labels.get(fastest)!.push(fastestLeast ? "least" : "most");

  const vs = (it: Itinerary): VsFastest => ({
    cyclingSec: cyclingSec(it) - cyclingSec(fastest),
    laterSec: laterSec(it, fastest, arriveBy),
    transfers: it.transfers - fastest.transfers,
    arriveBy,
  });
  const top = [...labels.entries()].map(([it, profiles]) => ({ ...it, profiles, ...(it === fastest ? {} : { vsFastest: vs(it) }) }));
  // The others stay as Transitous found them, but a long ride all the way only as Most cycling.
  // Behind a ride all the way, the trains that come closest to it, from both calls.
  const alternatives = unflagged
    ? uniqueOptions(bikesUnknown).filter((it) => !cancelled(it)).map((it): Itinerary => ({ ...it, bikesUnknown: true }))
    : available.filter((it) => !cancelled(it));
  const rest = hasTransit(fastest)
    ? found.filter((it) => !labels.has(it) && (hasTransit(it) || it.durationSec <= DIRECT_SHOWN_SEC)).sort(hopsLast)
    : alternatives
        .filter((it) => !labels.has(it) && hasTransit(it) && laterSec(it, fastest, arriveBy) <= TRAINS_UNDER_BIKE_LATER_SEC)
        .sort((a, b) => hopsLast(a, b) || sooner(a, b))
        .slice(0, TRAINS_UNDER_BIKE);
  const shown = [...top, ...rest.map((it) => ({ ...it, vsFastest: vs(it) }))];
  return { itineraries: cardOrder(shown, arriveBy), profiled: top.length };
}

/** The labels in the order their cards come (owner, 2026-12-29). */
const LABEL_ORDER: Profile[] = ["fastest", "least", "most"];

/**
 * The order of the cards (owner, 2026-12-29, replacing v0.5.10's least cycling first): Fastest,
 * then Least cycling, then Most cycling, whatever they ride; then the other train options by
 * arrival, those arriving more than 15 minutes after the earliest one that counts (not a short hop
 * or cancelled; with `arriveBy`, leaving more than 15 minutes before the latest) marked `later`
 * for "Other options", short hops and cancelled trains after them; and a ride all the way without
 * a label last.
 */
export function cardOrder(options: Itinerary[], arriveBy: boolean): Itinerary[] {
  const byTime = (a: Itinerary, b: Itinerary) => laterSec(a, b, arriveBy) || a.transfers - b.transfers || optionOrder(a, b);
  const rank = (it: Itinerary) => Math.min(...(it.profiles ?? []).map((p) => LABEL_ORDER.indexOf(p)));
  const labelled = options.filter((it) => it.profiles?.length).sort((a, b) => rank(a) - rank(b));
  const rest = options.filter((it) => !it.profiles?.length);
  const counted = options.filter((it) => !cancelled(it) && !isShortHop(it));
  const earliest = [...(counted.length > 0 ? counted : options)].sort(byTime)[0];
  if (!earliest) return options;
  const weak = (it: Itinerary) => cancelled(it) || isShortHop(it);
  const trains = rest.filter(hasTransit);
  const soon = trains.filter((it) => !weak(it) && laterSec(it, earliest, arriveBy) <= LEAST_LATER_SEC).sort(byTime);
  const later = trains
    .filter((it) => !soon.includes(it))
    .sort((a, b) => Number(weak(a)) - Number(weak(b)) || byTime(a, b))
    .map((it): Itinerary => ({ ...it, later: true }));
  const rides = rest.filter((it) => !hasTransit(it)).sort(byTime);
  return [...labelled, ...soon, ...later, ...rides];
}

/** The same lines from the same stops, at any time: one route. */
export function sameRoute(a: Itinerary, b: Itinerary): boolean {
  const key = (it: Itinerary) => it.legs.filter((l) => l.mode === "TRANSIT").map((l) => `${l.lineName}:${l.from.name}>${l.to.name}`).join("|");
  return key(a) === key(b);
}

const optionOrder = (a: Itinerary, b: Itinerary) => {
  const aKey = optionKey(a);
  const bKey = optionKey(b);
  return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
};

/**
 * Whether to search once more without the bike condition: both searches found only the ride
 * all the way (the Least cycling one may have failed), so the ride wins with nothing under it.
 */
export function wantsBikesUnknown(found: Itinerary[], least: Itinerary[] | null): boolean {
  return found.length > 0 && !found.some(hasTransit) && !(least ?? []).some(hasTransit);
}

/** The answer with that search's train options added; on any trouble (its daily limit, a failure), as it was. */
export async function withBikesUnknown(response: PlanResponse, search: () => Promise<Itinerary[]>): Promise<PlanResponse> {
  const found = await search().catch(() => []);
  const bikesUnknown = found.filter(hasTransit);
  return bikesUnknown.length > 0 ? { ...response, bikesUnknown } : response;
}

/** The label of the control that chooses which profile's card is selected (owner, 2026-12-16). */
export const SELECT_ROUTE_LABEL = "Select route";

/** Where the card with `profile` is; the first card when none has it. */
export function cardOf(itineraries: Itinerary[], profile: Profile): number {
  return Math.max(0, itineraries.findIndex((it) => it.profiles?.includes(profile)));
}

/** "Fastest · Most cycling". */
export function profileLabel(profiles: Profile[]): string {
  return profiles.map((id) => PROFILES.find((p) => p.id === id)!.label).join(" · ");
}

const minutes = (sec: number) => Math.round(Math.abs(sec) / 60);

/** "+8 min cycling · arrives 3 min later · 1 transfer fewer": only what differs, to the minute. */
export function vsFastestText(vs: VsFastest): string {
  const parts: string[] = [];
  const cycling = minutes(vs.cyclingSec);
  if (cycling > 0) parts.push(`${vs.cyclingSec > 0 ? "+" : "−"}${cycling} min cycling`);
  const later = minutes(vs.laterSec);
  if (later > 0) {
    const worse = vs.laterSec > 0;
    parts.push(vs.arriveBy ? `leaves ${later} min ${worse ? "earlier" : "later"}` : `arrives ${later} min ${worse ? "later" : "earlier"}`);
  }
  const transfers = Math.abs(vs.transfers);
  if (transfers > 0) parts.push(`${transfers} ${transfers === 1 ? "transfer" : "transfers"} ${vs.transfers > 0 ? "more" : "fewer"}`);
  return parts.join(" · ");
}

/** The profile whose card is selected (Select route), remembered on this device. */
export const FIRST_PROFILE_KEY = "bike-project:first-profile";

export function loadFirstProfile(storage?: Pick<Storage, "getItem">): Profile {
  try {
    const value = (storage ?? globalThis.localStorage)?.getItem(FIRST_PROFILE_KEY);
    return PROFILES.some((p) => p.id === value) ? (value as Profile) : "fastest";
  } catch {
    return "fastest";
  }
}

export function storeFirstProfile(profile: Profile, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? globalThis.localStorage)?.setItem(FIRST_PROFILE_KEY, profile);
  } catch {
    // Storage blocked: the choice holds until the page closes.
  }
}
