// Cobblestones on a bike leg. Transitous can't avoid them, but each step of its bike route
// names the OpenStreetMap way it follows; the server knows which Berlin ways are cobbled
// (lib/server/data/cobblestones.json) and adds up their metres. This file is the part
// without data, used by the server and the route cards.

import type { Itinerary } from "./contract";

/** Below this, a route's cobblestones aren't worth a word. */
export const COBBLES_SHOWN_FROM_M = 200;
/** An option this much later still counts as "about as fast". */
const ABOUT_AS_FAST_MS = 3 * 60_000;
/** Fewer means at most half the cobbles of the fastest option, and at least this much less. */
const MUCH_FEWER_M = 300;

/** The sorted ids back from the gaps between them, as the data file stores them. */
export function idsFromGaps(gaps: number[]): number[] {
  const ids: number[] = [];
  let id = 0;
  for (const gap of gaps) ids.push((id += gap));
  return ids;
}

/** Metres of a leg's steps on cobbled ways. A step without a way or a distance counts as smooth. */
export function cobbledMetres(steps: unknown, isCobbled: (wayId: number) => boolean): number {
  if (!Array.isArray(steps)) return 0;
  return steps.reduce<number>((sum, step) => {
    const { osmWay, distance } = (step ?? {}) as { osmWay?: unknown; distance?: unknown };
    const way = typeof osmWay === "number" ? osmWay : typeof osmWay === "string" ? Number(osmWay) : NaN;
    return Number.isFinite(way) && typeof distance === "number" && distance > 0 && isCobbled(way) ? sum + distance : sum;
  }, 0);
}

export function itineraryCobblesM(itinerary: Itinerary): number {
  return itinerary.legs.reduce((sum, leg) => sum + (leg.cobblestonesM ?? 0), 0);
}

/**
 * The option to mark "Fewer cobblestones", if any: when the fastest one has at least 200 m of
 * them, the first other option arriving at most 3 minutes later with at most half of them, and
 * at least 300 m less. The order isn't changed: the earliest arrival stays first.
 */
export function fewerCobblesIndex(itineraries: Itinerary[]): number | null {
  if (itineraries.length < 2) return null;
  const fastest = itineraries.reduce((best, it, i) => (Date.parse(it.endTime) < Date.parse(itineraries[best].endTime) ? i : best), 0);
  const worst = itineraryCobblesM(itineraries[fastest]);
  if (worst < COBBLES_SHOWN_FROM_M) return null;
  const arrives = Date.parse(itineraries[fastest].endTime);
  const i = itineraries.findIndex((it, j) => {
    if (j === fastest) return false;
    const cobbles = itineraryCobblesM(it);
    return Date.parse(it.endTime) - arrives <= ABOUT_AS_FAST_MS && cobbles <= worst / 2 && worst - cobbles >= MUCH_FEWER_M;
  });
  return i === -1 ? null : i;
}

/** "1.2 km", "350 m": rounded, as the card says it in passing. */
export function cobblesText(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 50) * 50} m`;
}
