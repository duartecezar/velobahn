import "server-only";

import type { Itinerary } from "@/lib/contract";
import type { ElevatorStates } from "@/lib/elevator-status";
import { withBoardingPositions } from "@/lib/boarding";
import { withElevators, withStationChecks, type ElevatorData } from "@/lib/elevators";
import data from "@/lib/server/data/elevators.json";

// The station elevators from OpenStreetMap (scripts/build-elevators.mjs), on the server only: the
// app gets the one for each bike leg with the route.

export const elevatorData = data as unknown as ElevatorData;

/**
 * The route with each bike leg that meets a train given its station's street elevator, when known,
 * and how a bike gets to each platform it boards, leaves or changes at (v0.5.0, the elevator modes).
 * With DB FaSta's states (v0.5.2), a leg goes to an elevator that works, and a platform whose every
 * elevator is out of service counts as stairs only; without them, OpenStreetMap alone. Each train
 * then says where to board it, to get off by that elevator (v0.5.4, lib/boarding.ts).
 */
export function routeWithElevators(itinerary: Itinerary, states?: ElevatorStates | null): Itinerary {
  const lifts = states ?? undefined;
  return withBoardingPositions(withStationChecks(withElevators(itinerary, elevatorData, lifts), elevatorData, lifts), elevatorData, lifts);
}
