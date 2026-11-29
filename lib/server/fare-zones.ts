import "server-only";

import type { Itinerary } from "@/lib/contract";
import { withFareZone, zoneIndex, type ZoneRow } from "@/lib/fare-zones";
import data from "@/lib/server/data/fare-zones.json";

// The VBB stations and their zones (scripts/build-fare-zones.mjs), on the server only: the app
// gets each route's farthest zone with it, for the bike ticket. Indexed once.

const index = zoneIndex(data.stations as ZoneRow[]);

/** The route with the farthest fare zone its trains reach (lib/fare-zones.ts). */
export function routeWithFareZone(itinerary: Itinerary): Itinerary {
  return withFareZone(itinerary, index);
}
