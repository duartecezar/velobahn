// How Velobahn is used, never by whom (v0.8.0, docs/decisions.md P11): totals per day, one number
// per name, in Frankfurt (lib/server/usage.ts). No row per event, no IP, no identifier, nothing on
// the phone, no address or coordinate.
// - From what the server already receives, always: each route search ("search"), one that found
//   nothing ("plan_no_result"), one that failed ("plan_error:<code>").
// - From the phone, only with the switch "Send anonymous usage counts" on (off unless turned on): at
//   Start, the route's profile, the bike, the elevator mode and the stations where its trains are
//   boarded and left ("station:<name>"). A station counted fewer than 5 times in a day is deleted
//   the next night.
// Whether the elevator mode changed the started route (P11) isn't counted: the ranking doesn't say.
// This file is the part without network: the words, the names, and the server's check.

import { containsCoordinate } from "./place-name";
import type { Itinerary } from "./contract";
import { PROFILES } from "./profiles";
import { BIKE_TYPES, ELEVATOR_MODES, type Settings } from "./settings";

export const USAGE_SWITCH_LABEL = "Send anonymous usage counts";
/**
 * What the switch changes, in three paragraphs (v0.9.0, D6): what turning it on adds, what is counted
 * even with it off, and how the totals are kept. The first two describe the switch.
 */
export const USAGE_TEXTS = [
  "With this on, tapping Start sends the route profile, bike type, elevator setting and stations where the route says to get on and off.",
  "Even with this off, Velobahn counts searches, including failed searches and those with no results.",
  "We store daily totals in Frankfurt (EU) without identifiers, IP addresses, street addresses or coordinates. We use no cookies. We delete station totals below five the next night.",
] as const;

/** At most this many station names per Start, each this long at most. */
export const MAX_STATIONS = 6;
export const MAX_STATION_CHARS = 60;
/** The server's limits: Start counts per IP and UTC day (kept in memory only), names per day in all. */
export const COUNTS_PER_IP = 20;
export const MAX_NAMES_PER_DAY = 300;
/** A day's station row under this is deleted the next night (supabase/migrations). */
export const STATION_KEPT_FROM = 5;

/** The trains whose stations are counted: S-Bahn, U-Bahn, regional trains and trams (as Settings' types). */
const TRAIN_MODES = new Set(["SUBURBAN", "SUBWAY", "REGIONAL_RAIL", "REGIONAL_FAST_RAIL", "TRAM"]);

/** What the phone sends at Start: names from fixed lists, and the stations' names as the route gives them. */
export interface StartCounts {
  profile: string;
  bike: string;
  elevators: string;
  stations: string[];
}

/**
 * A station's name as counted: letters, digits, spaces and the marks station names use, with a
 * letter; never something that looks like a coordinate or ends in a house number.
 */
export function isStationName(v: unknown): v is string {
  if (typeof v !== "string" || v.length === 0 || v.length > MAX_STATION_CHARS) return false;
  if (!/^[\p{L}\p{N} .,'’()/+&-]+$/u.test(v) || !/\p{L}/u.test(v)) return false;
  if (containsCoordinate(v)) return false;
  if (/\s\d{1,4}\s?[a-zA-Z]?$/.test(v)) return false;
  return true;
}

/** The started route's stations: where each train is boarded and left, once each, at most six. */
export function routeStations(it: Itinerary): string[] {
  const names: string[] = [];
  for (const leg of it.legs) {
    if (leg.mode !== "TRANSIT" || !TRAIN_MODES.has(leg.transitMode ?? "")) continue;
    for (const n of [leg.from.name, leg.to.name]) if (isStationName(n) && !names.includes(n)) names.push(n);
  }
  return names.slice(0, MAX_STATIONS);
}

/** What the phone sends at Start, from the started route and the settings it was found with. */
export function startCounts(it: Itinerary, settings: Settings): StartCounts {
  return {
    profile: it.profiles?.[0] ?? "other",
    bike: settings.bike,
    elevators: settings.elevators,
    stations: routeStations(it),
  };
}

const PROFILE_IDS = new Set<string>([...PROFILES.map((p) => p.id), "other"]);
const BIKE_IDS = new Set<string>(BIKE_TYPES.map((b) => b.id));
const ELEVATOR_IDS = new Set<string>(ELEVATOR_MODES.map((m) => m.id));

/** The names a Start adds one to, or null when anything isn't from the lists or isn't a station's name. */
export function startNames(v: unknown): string[] | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const c = v as Record<string, unknown>;
  if (typeof c.profile !== "string" || !PROFILE_IDS.has(c.profile)) return null;
  if (typeof c.bike !== "string" || !BIKE_IDS.has(c.bike)) return null;
  if (typeof c.elevators !== "string" || !ELEVATOR_IDS.has(c.elevators)) return null;
  if (!Array.isArray(c.stations) || c.stations.length > MAX_STATIONS || !c.stations.every(isStationName)) return null;
  const stations = [...new Set(c.stations as string[])];
  return ["start", `profile:${c.profile}`, `bike:${c.bike}`, `elevators:${c.elevators}`, ...stations.map((s) => `station:${s}`)];
}

/** A route search's names: always "search"; then whether it found nothing or failed, and how. */
export function planNames(outcome: { kind: "found" } | { kind: "none" } | { kind: "error"; code: string }): string[] {
  if (outcome.kind === "found") return ["search"];
  if (outcome.kind === "none") return ["search", "plan_no_result"];
  return ["search", `plan_error:${/^[a-z_]{1,30}$/.test(outcome.code) ? outcome.code : "other"}`];
}
