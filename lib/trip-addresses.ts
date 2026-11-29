// Street addresses for the CSV export of trips that don't have them yet (those from before
// v0.3.19, or whose lookup at Start failed). A name that is a saved place's gets that place's
// address; otherwise the first or last point of the trace is looked up once, by our server at
// Transitous, and the answer is kept on the trip. Without either, the CSV keeps the name.

import { placeAddress } from "./address";
import type { LatLon } from "./contract";
import type { TripRecord } from "./history";
import type { SavedPlace } from "./saved-places";

/** One reverse geocode (lib/api-client.ts): the address, or null; rejects on failure. */
export type Lookup = (at: LatLon) => Promise<string | null>;
/** At most this many lookups per export, out of the 1000 address searches a day; the rest keep their names until the next export. */
export const MAX_LOOKUPS = 60;
/** Lookups at once. */
const AT_ONCE = 4;

type End = "from" | "to";
export type Found = Pick<TripRecord, "fromAddress" | "toAddress">;

/** What is known for one end of a trip without its address: a saved place's own address, or a point to look up; null when nothing. */
export function addressSource(trip: TripRecord, end: End, saved: SavedPlace[]): { address: string } | { at: LatLon } | null {
  const entry = saved.find((e) => e.name === trip[end]);
  if (entry) {
    const address = placeAddress(entry.place);
    return address ? { address } : { at: { lat: entry.place.lat, lon: entry.place.lon } };
  }
  const parts = trip.track;
  if (!parts || parts.length === 0) return null;
  const [lon, lat] = end === "from" ? parts[0].points[0] : parts[parts.length - 1].points[parts[parts.length - 1].points.length - 1];
  return { at: { lat, lon } };
}

const pointKey = ({ lat, lon }: LatLon) => `${lat.toFixed(4)},${lon.toFixed(4)}`;
const field = (end: End) => (end === "from" ? "fromAddress" : "toAddress");

/** One export panel's budget, shared across period changes, including pending and failed lookups. */
export function exportLookup(lookup: Lookup): Lookup {
  const answers = new Map<string, Promise<string | null>>();
  let usedUp = false;
  return (at) => {
    const key = pointKey(at);
    const known = answers.get(key);
    if (known) return known;
    if (usedUp || answers.size >= MAX_LOOKUPS) return Promise.resolve(null);
    const answer = lookup(at).catch((err) => {
      if ((err as { code?: string } | null)?.code === "rate_limited") usedUp = true;
      throw err;
    });
    answers.set(key, answer);
    return answer;
  };
}


/**
 * The addresses still missing for these trips, by trip id. A failed lookup leaves the name; once
 * the day's address searches are used up, nothing more is asked. `onProgress` counts the lookups.
 */
export async function findAddresses(
  trips: TripRecord[],
  saved: SavedPlace[],
  lookup: Lookup,
  onProgress?: (done: number, of: number) => void,
  signal?: AbortSignal,
): Promise<Map<string, Found>> {
  const found = new Map<string, Found>();
  const set = (id: string, end: End, address: string) => found.set(id, { ...found.get(id), [field(end)]: address });
  const wanted = new Map<string, { at: LatLon; ends: { id: string; end: End }[] }>();
  for (const trip of trips) {
    for (const end of ["from", "to"] as const) {
      if (trip[field(end)]) continue;
      const source = addressSource(trip, end, saved);
      if (!source) continue;
      if ("address" in source) {
        set(trip.id, end, source.address);
        continue;
      }
      const key = pointKey(source.at);
      const point = wanted.get(key) ?? { at: source.at, ends: [] };
      point.ends.push({ id: trip.id, end });
      wanted.set(key, point);
    }
  }
  const points = [...wanted.values()].slice(0, MAX_LOOKUPS);
  const total = points.length;
  let done = 0;
  let usedUp = false;
  onProgress?.(0, total);
  const work = async () => {
    for (let point = points.shift(); point && !usedUp && !signal?.aborted; point = points.shift()) {
      try {
        const address = await lookup(point.at);
        if (address) for (const { id, end } of point.ends) set(id, end, address);
      } catch (err) {
        if ((err as { code?: string } | null)?.code === "rate_limited") usedUp = true;
      }
      onProgress?.(++done, total);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return found;
}
