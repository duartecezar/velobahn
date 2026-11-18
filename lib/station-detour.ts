// A long way round a station. Transitous' bike router can't take a bike through a station
// (footways, stairs and platforms are closed to bikes there; upstream issue motis-project/osr#164),
// so a bike leg that starts or ends at one sometimes rides round the block to reach the street
// the rider could have pushed to in a minute. The route stays as it is; the card and the trip
// only say so. No new call: the leg's own shape tells.

import type { Itinerary, Leg } from "./contract";
import { cumulativeDistances, distanceM, type LonLat } from "./geo";

/** Only the first (or last) stretch of the leg is looked at: further on, a detour isn't the station's. */
const LOOK_M = 2000;
/** The way ridden to a point is at least this many times the straight line from the station… */
const DETOUR_RATIO = 3;
/** …and at least this much longer: under it, pushing through wouldn't save much. */
const DETOUR_EXTRA_M = 400;

export type DetourSide = "start" | "end";

/**
 * Whether the line, from its first point (the station), rides a long way round: some point
 * within the first 2 km is reached after at least three times the straight distance, and at
 * least 400 m more than it. A street leaving the station straight, or with a turn or two,
 * never is.
 */
export function longWayRound(line: LonLat[]): boolean {
  if (line.length < 3) return false;
  const station = line[0];
  const along = cumulativeDistances(line);
  for (let i = 1; i < line.length && along[i] <= LOOK_M; i++) {
    const straight = distanceM(station, line[i]);
    if (along[i] >= DETOUR_RATIO * straight && along[i] - straight >= DETOUR_EXTRA_M) return true;
  }
  return false;
}

const isRidden = (leg: Leg | undefined) => leg?.mode === "BIKE" || leg?.mode === "WALK";

/**
 * The sides of each bike or push leg where it rides a long way round a station: its start
 * when it follows a train, its end when a train follows it.
 */
export function stationDetours(itinerary: Itinerary): Map<number, DetourSide[]> {
  const found = new Map<number, DetourSide[]>();
  itinerary.legs.forEach((leg, i) => {
    if (!isRidden(leg)) return;
    const sides: DetourSide[] = [];
    if (itinerary.legs[i - 1]?.mode === "TRANSIT" && longWayRound(leg.geometry)) sides.push("start");
    if (itinerary.legs[i + 1]?.mode === "TRANSIT" && longWayRound([...leg.geometry].reverse())) sides.push("end");
    if (sides.length > 0) found.set(i, sides);
  });
  return found;
}

/** What the card and the trip say about it. */
export function detourText(side: DetourSide): string {
  return side === "start"
    ? "Long way round the station. Pushing your bike through it may be quicker."
    : "Long way round the station ahead. Pushing your bike through it may be quicker.";
}
