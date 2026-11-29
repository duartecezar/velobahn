import "server-only";

import type { Itinerary } from "@/lib/contract";
import { withElevators, type ElevatorData } from "@/lib/elevators";
import data from "@/lib/server/data/elevators.json";

// The station elevators from OpenStreetMap (scripts/build-elevators.mjs), on the server only: the
// app gets the one for each bike leg with the route.

const elevators = data as unknown as ElevatorData;

/** The route with each bike leg that meets a train given its station's street elevator, when known. */
export function routeWithElevators(itinerary: Itinerary): Itinerary {
  return withElevators(itinerary, elevators);
}
