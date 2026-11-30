// The platform a train leaves from or arrives at, where the timetable knows it. Transitous has
// it for most U-Bahn and some S-Bahn stations; the BVG's departure board, already asked at
// Start and near each station (lib/train-status.ts), has it for all of them.

import type { BoardAt, Leg, LegPlace } from "./contract";

/** Trains, whose platforms are numbered; a tram or bus stop's "Pos. 2" is left out. */
export const PLATFORM_MODES = new Set(["SUBURBAN", "SUBWAY", "REGIONAL_RAIL", "REGIONAL_FAST_RAIL"]);

/** "2 (U8)" → "2": the line is on its badge already. Empty → undefined. */
export function cleanTrack(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const track = value
    .trim()
    .replace(/\s*\(.*\)$/, "")
    .trim();
  return track || undefined;
}

export interface Platform {
  track: string;
  /** The timetable's platform, when the train was moved to `track`. */
  was?: string;
}

/** A platform from a live value and the timetable's; null when neither is known. */
export function platformOf(track: unknown, scheduled?: unknown): Platform | null {
  const now = cleanTrack(track) ?? cleanTrack(scheduled);
  if (!now) return null;
  const planned = cleanTrack(scheduled);
  return planned && planned !== now ? { track: now, was: planned } : { track: now };
}

/** Where a train leg's train leaves from (`from`) or arrives (`to`); null for trams, buses and when unknown. */
export function legPlatform(leg: Leg, end: "from" | "to" = "from"): Platform | null {
  if (leg.mode !== "TRANSIT" || !PLATFORM_MODES.has(leg.transitMode ?? "")) return null;
  const place: LegPlace = leg[end];
  return platformOf(place.track, place.scheduledTrack);
}

/**
 * The platform to board from: the BVG's, when its board was asked about this train (at Start or
 * near the station) and gave one, as it is what the station's own displays show; else Transitous'.
 */
export function boardingPlatform(leg: Leg, bvg?: { platform?: string; plannedPlatform?: string }): Platform | null {
  if (bvg?.platform && legPlatform({ ...leg, from: { ...leg.from, track: bvg.platform } }) !== null) {
    return platformOf(bvg.platform, bvg.plannedPlatform);
  }
  return legPlatform(leg);
}

/** The leg with the BVG's platform written in, for a trip about to start. Unchanged without one. */
export function withBoardingPlatform(leg: Leg, bvg: { platform?: string; plannedPlatform?: string }): Leg {
  const platform = boardingPlatform(leg, bvg);
  if (!platform || !bvg.platform) return leg;
  const { track: _track, scheduledTrack: _scheduled, ...from } = leg.from;
  return { ...leg, from: { ...from, track: platform.track, ...(platform.was ? { scheduledTrack: platform.was } : {}) } };
}

/** "Platform 2", or "Platform 3 (was 1)" when the train was moved. */
export function platformText(platform: Platform, word = "Platform"): string {
  return `${word} ${platform.track}${platform.was ? ` (was ${platform.was})` : ""}`;
}

/** "Board at the front": the part of the train that stops by the elevator at the get-off station (lib/boarding.ts). */
export function boardAtText(at: BoardAt): string {
  return at === "middle" ? "Board in the middle" : `Board at the ${at}`;
}
