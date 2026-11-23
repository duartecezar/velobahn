// The three route profiles, side by side (docs/decisions.md P3). Fastest wins among the
// earliest arrivals; Least cycling and Most cycling ride the least and the most within a
// few minutes of it. Least cycling has its own /plan call with short rides to
// and from the trains (lib/server/transitous.ts), because one search doesn't always find it.
// This file is the part without network: picking the three, and saying how each differs.

import type { Itinerary, PlanResponse } from "./contract";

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

/** What is shown: the profiles' options first, `first` at the top, then the other options by arrival. */
export interface Ranked {
  itineraries: Itinerary[];
  /** How many of them, from the top, carry a profile. */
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
 */
export function rankProfiles(
  found: Itinerary[],
  least: Itinerary[] | null,
  arriveBy: boolean,
  first: Profile = "fastest",
  bikesUnknown: Itinerary[] = [],
): Ranked {
  found = uniqueOptions(found);
  const usable = found.filter((it) => !cancelled(it));
  const sooner = (a: Itinerary, b: Itinerary) => {
    const timing = laterSec(a, b, arriveBy) || a.durationSec - b.durationSec || a.transfers - b.transfers;
    // Exact ties must not depend on the order the searches returned their options.
    const aKey = optionKey(a);
    const bKey = optionKey(b);
    return timing || (aKey < bKey ? -1 : aKey > bKey ? 1 : 0);
  };
  const earliest = [...usable].sort(sooner)[0];
  if (!earliest) return { itineraries: found, profiled: 0 };
  const fastest = usable
    .filter((it) => laterSec(it, earliest, arriveBy) <= FASTEST_TIE_SEC)
    .sort((a, b) => a.transfers - b.transfers || cyclingSec(a) - cyclingSec(b) || subway(a) - subway(b) || sooner(a, b))[0];

  // Least cycling looks at both calls; an option found by both counts once, as the main search's.
  const pool = uniqueOptions([...found, ...(least ?? [])]).filter((it) => !cancelled(it));
  const within = (maxLater: number) => pool.filter((it) => laterSec(it, fastest, arriveBy) <= maxLater);
  const fewest = within(LEAST_LATER_SEC).sort((a, b) => cyclingSec(a) - cyclingSec(b) || sooner(a, b))[0];
  const most = within(MOST_LATER_SEC).sort((a, b) => cyclingSec(b) - cyclingSec(a) || sooner(a, b))[0];

  const labels = new Map<Itinerary, Profile[]>([[fastest, ["fastest"]]]);
  const fastestToo: Profile[] = [];
  if (fewest === fastest) fastestToo.push("least");
  else if (cyclingSec(fastest) - cyclingSec(fewest) >= LEAST_SAVES_SEC) labels.set(fewest, ["least"]);
  if (most === fastest) fastestToo.push("most");
  else if (cyclingSec(most) - cyclingSec(fastest) >= MOST_RIDES_SEC) labels.set(most, ["most"]);
  // Riding both the least and the most: it is the only option near its time, so just Fastest.
  if (fastestToo.length === 1) labels.get(fastest)!.push(fastestToo[0]);

  const order = (labelsOf: Profile[]) => (labelsOf.includes(first) ? -1 : PROFILES.findIndex((p) => p.id === labelsOf[0]));
  const profiled = [...labels.entries()].sort(([, a], [, b]) => order(a) - order(b));
  const vs = (it: Itinerary): VsFastest => ({
    cyclingSec: cyclingSec(it) - cyclingSec(fastest),
    laterSec: laterSec(it, fastest, arriveBy),
    transfers: it.transfers - fastest.transfers,
    arriveBy,
  });
  const top = profiled.map(([it, profiles]) => ({ ...it, profiles, ...(it === fastest ? {} : { vsFastest: vs(it) }) }));
  // The others stay as Transitous found them, but a long ride all the way only as Most cycling.
  // Behind a ride all the way, the trains that come closest to it, from both calls.
  const alternatives = wantsBikesUnknown(found, least)
    ? uniqueOptions(bikesUnknown).filter((it) => !cancelled(it)).map((it): Itinerary => ({ ...it, bikesUnknown: true }))
    : pool;
  const others = hasTransit(fastest)
    ? found.filter((it) => !labels.has(it) && (hasTransit(it) || it.durationSec <= DIRECT_SHOWN_SEC))
    : alternatives
        .filter((it) => !labels.has(it) && hasTransit(it) && laterSec(it, fastest, arriveBy) <= TRAINS_UNDER_BIKE_LATER_SEC)
        .sort(sooner)
        .slice(0, TRAINS_UNDER_BIKE);
  return { itineraries: [...top, ...others], profiled: top.length };
}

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

/**
 * The same options with `first` at the top: the profile cards in their new order, each with the
 * Fewer cobblestones option right after the one it comes from, and the others as they were.
 */
export function reorder(itineraries: Itinerary[], first: Profile): Itinerary[] {
  const groups: Itinerary[][] = [];
  for (const it of itineraries) {
    if (it.fewerCobbles && groups.length > 0) groups[groups.length - 1].push(it);
    else groups.push([it]);
  }
  const rank = (group: Itinerary[]) => {
    const profiles = group[0].profiles;
    if (!profiles) return PROFILES.length;
    return profiles.includes(first) ? -1 : PROFILES.findIndex((p) => p.id === profiles[0]);
  };
  return groups.sort((a, b) => rank(a) - rank(b)).flat();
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

/** The profile shown first, remembered on this device. */
export const FIRST_PROFILE_KEY = "bike-project:first-profile";

export function loadFirstProfile(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): Profile {
  try {
    const value = storage?.getItem(FIRST_PROFILE_KEY);
    return PROFILES.some((p) => p.id === value) ? (value as Profile) : "fastest";
  } catch {
    return "fastest";
  }
}

export function storeFirstProfile(profile: Profile, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(FIRST_PROFILE_KEY, profile);
  } catch {
    // Storage blocked: the choice holds until the page closes.
  }
}
