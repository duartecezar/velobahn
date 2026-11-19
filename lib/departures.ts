// Departures from a MOTIS /stoptimes answer: of one line from one stop (a train leg opened),
// or of every train at a station (the station card). Kept apart from lib/server so it can be
// tested without the server.

import type { Departure } from "./contract";
import { platformOf } from "./platform";

interface MotisStopTime {
  place?: { departure?: unknown; scheduledDeparture?: unknown; track?: unknown; scheduledTrack?: unknown; cancelled?: unknown };
  realTime?: unknown;
  mode?: unknown;
  routeColor?: unknown;
  headsign?: unknown;
  routeShortName?: unknown;
  displayName?: unknown;
  directionId?: unknown;
  cancelled?: unknown;
  tripCancelled?: unknown;
  bikesAllowed?: unknown;
  pickupDropoffType?: unknown;
  /** The timetable it comes from, e.g. "de_VBB.gtfs.zip/stop_times.txt:123". */
  source?: unknown;
}

/**
 * Whether a train takes bikes, when the timetable really says. The VBB's own timetable marks it
 * (true on S-Bahn, U-Bahn and trams, false on day buses); the regional trains Transitous takes
 * from Germany's national timetable (DELFI) all come as false, even those that do take bikes,
 * so a false from any other timetable means "not known" (checked 2026-11-19, Gesundbrunnen).
 */
function bikesKnown(st: MotisStopTime): boolean | undefined {
  if (st.bikesAllowed === true) return true;
  if (st.bikesAllowed === false && typeof st.source === "string" && st.source.startsWith("de_VBB")) return false;
  return undefined;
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
      const color =
        typeof st.routeColor === "string" && /^#?[0-9a-f]{6}$/i.test(st.routeColor) ? `#${st.routeColor.replace(/^#/, "")}` : undefined;
      // "2 (U8)": the line is on the badge already.
      const platform = platformOf(st.place?.track, st.place?.scheduledTrack);
      const departure: Departure = {
        line: name,
        ...(typeof st.mode === "string" ? { mode: st.mode } : {}),
        ...(color ? { color } : {}),
        headsign: typeof st.headsign === "string" ? st.headsign : "",
        time,
        scheduledTime: scheduled,
        realTime: st.realTime === true,
        cancelled,
        ...(platform ? { track: platform.track } : {}),
        ...(platform?.was ? { scheduledTrack: platform.was } : {}),
        ...(bikesKnown(st) !== undefined ? { bikesAllowed: bikesKnown(st) } : {}),
      };
      return [departure];
    })
    .sort((a, b) => Date.parse(a.scheduledTime) - Date.parse(b.scheduledTime));
}

/** The trains a station card shows: S-Bahn, U-Bahn and regional trains, as the routes use them. */
export const STATION_MODES = "SUBURBAN,SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL";
/** Platforms this far from the station's point on the map belong to it; S and U often have separate ones. */
export const STATION_RADIUS_M = 200;
/** Asked for, and kept, per station: the card shows the first 8 and then 8 more at a time. */
export const STATION_DEPARTURES = 24;
export const STATION_SHOWN = 8;

/** A station's board: every train in the order it actually leaves, delays included. */
export function stationBoard(raw: unknown): Departure[] {
  return toDepartures(raw)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .slice(0, STATION_DEPARTURES);
}

/** When a departure leaves, for the card: "now", "4 min" within the hour, then the clock time; and minutes late. */
export function leavesIn(departure: Departure, nowMs: number): { minutes: number | null; lateMin: number } {
  const minutes = Math.round((Date.parse(departure.time) - nowMs) / 60_000);
  const lateMin = Math.round((Date.parse(departure.time) - Date.parse(departure.scheduledTime)) / 60_000);
  return { minutes: minutes < 60 ? Math.max(0, minutes) : null, lateMin };
}
