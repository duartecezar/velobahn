// Departures of one line from one stop, from a MOTIS /stoptimes answer. Kept apart
// from lib/server so it can be tested without the server.

import type { Departure } from "./contract";

interface MotisStopTime {
  place?: { departure?: unknown; scheduledDeparture?: unknown; track?: unknown; cancelled?: unknown };
  realTime?: unknown;
  headsign?: unknown;
  routeShortName?: unknown;
  displayName?: unknown;
  directionId?: unknown;
  cancelled?: unknown;
  tripCancelled?: unknown;
  bikesAllowed?: unknown;
  pickupDropoffType?: unknown;
}

/**
 * The departures of `line` in `directionId` (all when missing), in time order.
 * Cancelled ones stay, marked as such.
 */
export function toDepartures(raw: unknown, line?: string, directionId?: string): Departure[] {
  const stopTimes = (raw as { stopTimes?: unknown })?.stopTimes;
  if (!Array.isArray(stopTimes)) return [];
  return (stopTimes as MotisStopTime[])
    .flatMap((st) => {
      const name = typeof st.routeShortName === "string" && st.routeShortName ? st.routeShortName : st.displayName;
      const time = st.place?.departure;
      const scheduled = st.place?.scheduledDeparture ?? time;
      if (typeof name !== "string" || typeof time !== "string" || typeof scheduled !== "string") return [];
      if (line && name !== line) return [];
      if (directionId && typeof st.directionId === "string" && st.directionId !== directionId) return [];
      const cancelled = st.cancelled === true || st.tripCancelled === true || st.place?.cancelled === true;
      // A train that doesn't stop here for boarding is not a departure, unless it is cancelled anyway.
      if (st.pickupDropoffType === "NOT_ALLOWED" && !cancelled) return [];
      const departure: Departure = {
        line: name,
        headsign: typeof st.headsign === "string" ? st.headsign : "",
        time,
        scheduledTime: scheduled,
        realTime: st.realTime === true,
        cancelled,
        ...(typeof st.place?.track === "string" && st.place.track ? { track: st.place.track } : {}),
        ...(typeof st.bikesAllowed === "boolean" ? { bikesAllowed: st.bikesAllowed } : {}),
      };
      return [departure];
    })
    .sort((a, b) => Date.parse(a.scheduledTime) - Date.parse(b.scheduledTime));
}
