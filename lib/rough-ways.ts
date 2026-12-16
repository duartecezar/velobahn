// Rough ways (owner, 2026-12-04): dirt tracks and paths a bike isn't meant to take. Transitous' bike
// routes may follow one, and its bike profile can't be changed; so, as with cobblestones, the server
// knows which Berlin ways are rough (lib/server/data/rough-ways.json, built by
// scripts/build-rough-ways.mjs with this same rule) and adds up a bike leg's metres on them, and the
// app asks BRouter once for a way round (lib/fewer-cobbles.ts). Ways marked private or no access
// aren't here: Transitous already keeps off them.

/** Ways like a track, where the surface decides whether a bike gets through. */
export const ROUGH_HIGHWAYS = ["track", "path", "bridleway"];
/** Loose or soft surfaces. Fine gravel and compacted ride well and aren't here. */
const UNPAVED = new Set(["unpaved", "dirt", "earth", "ground", "grass", "mud", "sand", "gravel", "pebblestone", "woodchips", "rock"]);
const SOFT_TRACK = new Set(["grade3", "grade4", "grade5"]);
/** Tagged smooth enough to ride, whatever the surface. */
const SMOOTH = new Set(["excellent", "good", "intermediate"]);
/** Bikes let on: the way is meant for them, rough or not. */
const BIKES_LET_ON = new Set(["yes", "designated", "permissive"]);

/** Rough, by a way's OpenStreetMap tags: an unpaved or grade 3–5 track or path that bikes aren't let on and isn't tagged smooth. */
export function isRough(tags: Record<string, string | undefined>): boolean {
  if (!ROUGH_HIGHWAYS.includes(tags.highway ?? "")) return false;
  if (BIKES_LET_ON.has(tags.bicycle ?? "") || SMOOTH.has(tags.smoothness ?? "")) return false;
  if (tags.surface) return UNPAVED.has(tags.surface);
  return SOFT_TRACK.has(tags.tracktype ?? "");
}
