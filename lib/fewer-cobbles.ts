// A way round the cobblestones. Transitous can't avoid them, so when one of its bike legs has
// a lot, our server asks BRouter once for the same ride with a profile that hates them
// (lib/server/brouter.ts), and the app offers it as one more option, "Fewer cobblestones".
// This file is the part without network: reading BRouter's answer, picking the leg, and
// building the new option.

import type { BikeRoute, Itinerary, Leg, Step } from "./contract";
import { cumulativeDistances, distanceM, turnAt, type LonLat } from "./geo";

/** 13.3 km/h, the speed Transitous plans with when the rider set none (lib/settings.ts). */
export const CYCLING_MPS = 3.69;
/**
 * A leg is worth a way round from this much: the new option needs 300 m fewer, so a leg with
 * less could never give one.
 */
export const ASK_FROM_M = 300;
const MUCH_FEWER_M = 300;
/** The way round may cost 5 minutes, or a quarter of the leg's time when that is more. */
const EXTRA_MIN_SEC = 5 * 60;
const EXTRA_SHARE = 0.25;
/** A route end further than this from the leg's own end is joined to it with a straight line. */
const JOIN_M = 5;

// BRouter's surface values for cobblestones; it doesn't know unhewn_cobblestone or cobblestone:flattened.
const COBBLED = new Set(["sett", "cobblestone"]);
const NOT_RIDDEN = new Set(["footway", "steps", "pedestrian"]);
const LANE = /^(lane|track|separate|opposite_lane|opposite_track|shared_busway)$/;

/** BRouter's GeoJSON answer, the parts read here. */
interface BrouterAnswer {
  features?: {
    geometry?: { coordinates?: unknown };
    properties?: { "track-length"?: unknown; messages?: unknown; voicehints?: unknown };
  }[];
}

/** The way tags of one row of BRouter's messages, e.g. "highway=residential surface=sett". */
function tagsOf(text: unknown): Record<string, string> {
  if (typeof text !== "string") return {};
  return Object.fromEntries(
    text
      .split(" ")
      .map((pair) => pair.split("="))
      .filter((kv) => kv.length === 2),
  );
}

/** Cobbled, by the same rule as our data file (scripts/build-cobblestones.mjs). */
function isCobbled(tags: Record<string, string>): boolean {
  if (!COBBLED.has(tags.surface) || NOT_RIDDEN.has(tags.highway)) return false;
  return !Object.entries(tags).some(([k, v]) => k.startsWith("cycleway") && !k.includes("surface") && LANE.test(v));
}

/** Turn-by-turn steps at the points BRouter marks as turns, their direction from the route's shape like Transitous' ones. */
export function stepsAlong(line: LonLat[], turns: number[]): Step[] {
  const along = cumulativeDistances(line);
  const at = [...new Set([0, ...turns.filter((i) => i > 0 && i < line.length - 1)])].sort((a, b) => a - b);
  const steps: Step[] = [];
  at.forEach((i, n) => {
    const direction = n === 0 ? "DEPART" : turnAt(line, i);
    if (direction === "CONTINUE") return;
    steps.push({ direction, streetName: "", distanceM: 0, at: line[i], unnamed: true });
  });
  // Each step's distance runs to the next one, the last to the end.
  steps.forEach((step, n) => {
    const from = along[line.indexOf(step.at)];
    const next = steps[n + 1];
    step.distanceM = Math.round((next ? along[line.indexOf(next.at)] : along[along.length - 1]) - from);
  });
  return steps;
}

/** The route in BRouter's answer, or null if it doesn't have the shape this reader knows. */
export function readBrouter(answer: unknown): BikeRoute | null {
  const feature = (answer as BrouterAnswer | null)?.features?.[0];
  const coordinates = feature?.geometry?.coordinates;
  const props = feature?.properties;
  if (!Array.isArray(coordinates) || coordinates.length < 2 || !props) return null;
  const line: LonLat[] = [];
  for (const c of coordinates) {
    if (!Array.isArray(c) || typeof c[0] !== "number" || typeof c[1] !== "number") return null;
    line.push([c[0], c[1]]);
  }
  const lengthM = Number(props["track-length"]);
  if (!Number.isFinite(lengthM) || lengthM <= 0) return null;

  // Messages: a header row, then one row per way piece with its distance and way tags.
  let cobblestonesM = 0;
  const messages = Array.isArray(props.messages) ? (props.messages as unknown[][]) : [];
  const header = messages[0];
  const distance = Array.isArray(header) ? header.indexOf("Distance") : -1;
  const tags = Array.isArray(header) ? header.indexOf("WayTags") : -1;
  if (distance >= 0 && tags >= 0) {
    for (const row of messages.slice(1)) {
      if (Array.isArray(row) && isCobbled(tagsOf(row[tags]))) cobblestonesM += Number(row[distance]) || 0;
    }
  }
  // Voice hints: [index into the line, command, …].
  const hints = Array.isArray(props.voicehints) ? (props.voicehints as unknown[][]) : [];
  const turns = hints.map((h) => (Array.isArray(h) ? Number(h[0]) : NaN)).filter((i) => Number.isInteger(i));
  return { geometry: line, lengthM: Math.round(lengthM), cobblestonesM: Math.round(cobblestonesM), steps: stepsAlong(line, turns) };
}

/** The bike leg worth a way round: the most cobbled one of the earliest option that has one from 300 m. */
export function legToAvoid(itineraries: Itinerary[]): { index: number; legIndex: number } | null {
  const byArrival = itineraries.map((it, index) => ({ it, index })).sort((a, b) => Date.parse(a.it.endTime) - Date.parse(b.it.endTime));
  for (const { it, index } of byArrival) {
    if (it.fewerCobbles) continue;
    let best = -1;
    it.legs.forEach((leg, i) => {
      if (leg.mode === "BIKE" && (leg.cobblestonesM ?? 0) >= ASK_FROM_M && (best === -1 || leg.cobblestonesM! > it.legs[best].cobblestonesM!)) best = i;
    });
    if (best !== -1) return { index, legIndex: best };
  }
  return null;
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * The option with the leg replaced by the way round, or null if it isn't worth it: it needs
 * at most half the cobblestones and 300 m fewer, and at most 5 minutes (or a quarter of the
 * leg's time) more. Before a train it must still catch it with the same margin: the rider
 * leaves earlier, but not before `earliestMs` nor before the leg before ends. Otherwise
 * (the last leg) it arrives later. `mps`: the rider's speed, which the search planned with.
 */
export function withFewerCobbles(itinerary: Itinerary, legIndex: number, route: BikeRoute, earliestMs: number, mps = CYCLING_MPS): Itinerary | null {
  const leg = itinerary.legs[legIndex];
  if (leg?.mode !== "BIKE") return null;
  const cobbles = leg.cobblestonesM ?? 0;
  if (route.cobblestonesM > cobbles / 2 || cobbles - route.cobblestonesM < MUCH_FEWER_M) return null;
  const durationSec = Math.round(route.lengthM / mps);
  if (durationSec - leg.durationSec > Math.max(EXTRA_MIN_SEC, EXTRA_SHARE * leg.durationSec)) return null;

  const next = itinerary.legs[legIndex + 1];
  const previous = itinerary.legs[legIndex - 1];
  let startMs = Date.parse(leg.startTime);
  let endMs = Date.parse(leg.endTime);
  if (next?.mode === "TRANSIT") {
    startMs = endMs - durationSec * 1000;
    const notBefore = Math.max(earliestMs, previous ? Date.parse(previous.endTime) : -Infinity);
    if (startMs < notBefore) return null;
  } else if (next) {
    return null;
  } else {
    endMs = startMs + durationSec * 1000;
  }

  // BRouter starts and ends on the nearest street: joined to the leg's own ends, so the map line meets them.
  const from: LonLat = [leg.from.lon, leg.from.lat];
  const to: LonLat = [leg.to.lon, leg.to.lat];
  const geometry = [...route.geometry];
  if (distanceM(from, geometry[0]) > JOIN_M) geometry.unshift(from);
  if (distanceM(to, geometry[geometry.length - 1]) > JOIN_M) geometry.push(to);

  const { elevationUpM: _up, elevationDownM: _down, cobblestonesM: _cobbles, ...rest } = leg;
  const replaced: Leg = {
    ...rest,
    startTime: iso(startMs),
    endTime: iso(endMs),
    durationSec,
    distanceM: route.lengthM,
    geometry,
    steps: route.steps,
    ...(route.cobblestonesM > 0 ? { cobblestonesM: route.cobblestonesM } : {}),
  };
  const legs = itinerary.legs.map((l, i) => (i === legIndex ? replaced : l));
  // Not the profile of the option it comes from: that one keeps its label, this one is a variant of it.
  const { profiles: _profiles, vsFastest: _vs, ...source } = itinerary;
  const start = Date.parse(legs[0].startTime);
  const end = Date.parse(legs[legs.length - 1].endTime);
  const durationTotal = Math.round((end - start) / 1000);
  return {
    ...source,
    startTime: legs[0].startTime,
    endTime: legs[legs.length - 1].endTime,
    durationSec: durationTotal,
    legs,
    fewerCobbles: { extraSec: durationTotal - itinerary.durationSec },
  };
}

/** The options with the new one right after the one it comes from. */
export function insertAfter(itineraries: Itinerary[], index: number, option: Itinerary): Itinerary[] {
  return [...itineraries.slice(0, index + 1), option, ...itineraries.slice(index + 1)];
}

/** "+2 min", or "same time" when it takes no longer. */
export function extraText(extraSec: number): string {
  const min = Math.round(extraSec / 60);
  return min <= 0 ? "same time" : `+${min} min`;
}
