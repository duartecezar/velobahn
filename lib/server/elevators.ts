import "server-only";

import type { Itinerary } from "@/lib/contract";
import { withElevators, withStationChecks, type ElevatorData } from "@/lib/elevators";
import data from "@/lib/server/data/elevators.json";

// The station elevators from OpenStreetMap (scripts/build-elevators.mjs), on the server only: the
// app gets the one for each bike leg with the route.

const elevators = data as unknown as ElevatorData;

/**
 * The route with each bike leg that meets a train given its station's street elevator, when known,
 * and how a bike gets to each platform it boards, leaves or changes at (v0.5.0, the elevator modes).
 */
export function routeWithElevators(itinerary: Itinerary): Itinerary {
  return withStationChecks(withElevators(itinerary, elevators), elevators);
}
