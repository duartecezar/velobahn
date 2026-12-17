// A way round the cobblestones, or round rough ways (lib/rough-ways.ts). Transitous can't avoid
// them, so when one of its bike legs has a lot of cobblestones, or any stretch of a rough way, our
// server asks BRouter once for the same ride with a profile that hates them (lib/server/brouter.ts),
// and the app offers it as one more option, "Fewer cobblestones" (or the rough ways' words).
// This file is the part without network: reading BRouter's answer, picking the leg, and
// building the new option.

import type { BikeRoute, Itinerary, Leg, Step } from "./contract";
import { cobblesText, itineraryCobblesM } from "./cobblestones";
import { cumulativeDistances, distanceM, turnAt, type LonLat } from "./geo";
import { isRough } from "./rough-ways";
import { withoutJogs, withUTurns } from "./turns";

/** 13.3 km/h, the speed Transitous plans with when the rider set none (lib/settings.ts). */
export const CYCLING_MPS = 3.69;
/**
 * A leg is worth a way round from this much: the new option needs 300 m fewer, so a leg with
 * less could never give one.
 */
export const ASK_FROM_M = 300;
const MUCH_FEWER_M = 300;
/**
 * No way round the cobblestones while another option listed rides under this much of them and
 * arrives at most COVERED_WITHIN_MS after the one it would be for (roadmap, 2026-12-17): a way round
 * could never beat that option by 300 m. On 30 searches between public squares, 16 asks instead of
 * 29, and every way round that rode 300 m fewer than the whole list still shown.
 */
const COVERED_UNDER_M = 300;
const COVERED_WITHIN_MS = 5 * 60_000;
/** A leg with this much of rough ways is worth a way round, which needs this much fewer. */
export const ROUGH_ASK_FROM_M = 50;
const ROUGH_FEWER_M = 50;
/** The card's words for a way round rough ways (design, 2026-12-16); any later wording changes here only. */
export const ROUGH_ROUND_NOTE = "Avoids dirt tracks";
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

/** One of BRouter's voice hints: where on the line, and its command (with the exit, at a roundabout). */
export interface VoiceHint {
  index: number;
  command?: number;
  exit?: number;
}

/**
 * BRouter's own word for the turns the route's shape can't tell (its GeoJSON command numbers):
 * keep left or right at a fork, a U-turn, a roundabout and its exit. Other turns go by the shape.
 */
function commandDirection(hint: VoiceHint): Pick<Step, "direction" | "exit"> | null {
  switch (hint.command) {
    case 8:
      return { direction: "KEEP_LEFT" };
    case 9:
      return { direction: "KEEP_RIGHT" };
    case 10:
    case 15:
      return { direction: "UTURN_LEFT" };
    case 11:
      return { direction: "UTURN_RIGHT" };
    // Counterclockwise in right-hand traffic, as in Berlin.
    case 13:
      return { direction: "CIRCLE_COUNTERCLOCKWISE", ...(hint.exit ? { exit: hint.exit } : {}) };
    case 14:
      return { direction: "CIRCLE_CLOCKWISE", ...(hint.exit ? { exit: hint.exit } : {}) };
    default:
      return null;
  }
}

/** Turn-by-turn steps at the points BRouter marks as turns, their direction from the route's shape like Transitous' ones. */
export function stepsAlong(line: LonLat[], turns: (number | VoiceHint)[]): Step[] {
  const along = cumulativeDistances(line);
  const hints = new Map<number, VoiceHint>();
  for (const t of turns) {
    const hint = typeof t === "number" ? { index: t } : t;
    if (hint.index > 0 && hint.index < line.length - 1) hints.set(hint.index, hint);
  }
  const at = [0, ...[...hints.keys()].sort((a, b) => a - b)];
  const steps: Step[] = [];
  at.forEach((i, n) => {
    const said = n === 0 ? null : commandDirection(hints.get(i)!);
    const direction = n === 0 ? "DEPART" : (said?.direction ?? turnAt(line, i));
    if (direction === "CONTINUE") return;
    steps.push({ direction, streetName: "", distanceM: 0, at: line[i], unnamed: true, ...(said?.exit ? { exit: said.exit } : {}) });
  });
  // Each step's distance runs to the next one, the last to the end.
  steps.forEach((step, n) => {
    const from = along[line.indexOf(step.at)];
    const next = steps[n + 1];
    step.distanceM = Math.round((next ? along[line.indexOf(next.at)] : along[along.length - 1]) - from);
  });
  return withoutJogs(withUTurns(steps, line), line);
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
  let roughM = 0;
  const messages = Array.isArray(props.messages) ? (props.messages as unknown[][]) : [];
  const header = messages[0];
  const distance = Array.isArray(header) ? header.indexOf("Distance") : -1;
  const tags = Array.isArray(header) ? header.indexOf("WayTags") : -1;
  if (distance >= 0 && tags >= 0) {
    for (const row of messages.slice(1)) {
      if (!Array.isArray(row)) continue;
      const wayTags = tagsOf(row[tags]);
      if (isCobbled(wayTags)) cobblestonesM += Number(row[distance]) || 0;
      if (isRough(wayTags)) roughM += Number(row[distance]) || 0;
    }
  }
  // Voice hints: [index into the line, command, roundabout exit, …].
  const hints = Array.isArray(props.voicehints) ? (props.voicehints as unknown[][]) : [];
  const turns = hints.flatMap((h): VoiceHint[] => {
    const index = Array.isArray(h) ? Number(h[0]) : NaN;
    if (!Number.isInteger(index)) return [];
    const command = Number(h[1]);
    const exit = Number(h[2]);
    return [{ index, ...(Number.isInteger(command) ? { command } : {}), ...(Number.isInteger(exit) && exit > 0 ? { exit } : {}) }];
  });
  return {
    geometry: line,
    lengthM: Math.round(lengthM),
    cobblestonesM: Math.round(cobblestonesM),
    roughM: Math.round(roughM),
    steps: stepsAlong(line, turns),
  };
}

/** Whether another option listed, one that runs, already rides few cobblestones and arrives at most 5 min later. */
function covered(it: Itinerary, all: Itinerary[]): boolean {
  const by = Date.parse(it.endTime) + COVERED_WITHIN_MS;
  return all.some(
    (o) => o !== it && !o.fewerCobbles && !o.legs.some((l) => l.cancelled) && itineraryCobblesM(o) < COVERED_UNDER_M && Date.parse(o.endTime) <= by,
  );
}

/**
 * The bike leg worth a way round, one for the whole search: of the earliest option that has one,
 * its most cobbled leg from 300 m, unless another option already spares the rider the cobblestones
 * (`covered`; never for Bike only), else its leg with the most rough ways, from 50 m.
 */
export function legToAvoid(itineraries: Itinerary[], { bikeOnly = false }: { bikeOnly?: boolean } = {}): { index: number; legIndex: number } | null {
  const byArrival = itineraries.map((it, index) => ({ it, index })).sort((a, b) => Date.parse(a.it.endTime) - Date.parse(b.it.endTime));
  const most = (it: Itinerary, of: (leg: Leg) => number, from: number) => {
    let best = -1;
    it.legs.forEach((leg, i) => {
      if (leg.mode === "BIKE" && of(leg) >= from && (best === -1 || of(leg) > of(it.legs[best]))) best = i;
    });
    return best;
  };
  for (const { it, index } of byArrival) {
    if (it.fewerCobbles) continue;
    const cobbled = !bikeOnly && covered(it, itineraries) ? -1 : most(it, (leg) => leg.cobblestonesM ?? 0, ASK_FROM_M);
    const best = cobbled !== -1 ? cobbled : most(it, (leg) => leg.roughM ?? 0, ROUGH_ASK_FROM_M);
    if (best !== -1) return { index, legIndex: best };
  }
  return null;
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * The option with the leg replaced by the way round, or null if it isn't worth it: it needs
 * at most half the cobblestones and 300 m fewer, or at most half the rough ways and 50 m fewer
 * (then marked `rough`), without 300 m more cobblestones or 50 m more rough ways, and at most
 * 5 minutes (or a quarter of the leg's time) more. Before a train it must still catch it with the same margin: the rider
 * leaves earlier, but not before `earliestMs` nor before the leg before ends. Otherwise
 * (the last leg) it arrives later. `mps`: the rider's speed, which the search planned with.
 */
export function withFewerCobbles(itinerary: Itinerary, legIndex: number, route: BikeRoute, earliestMs: number, mps = CYCLING_MPS): Itinerary | null {
  const leg = itinerary.legs[legIndex];
  if (leg?.mode !== "BIKE") return null;
  const cobbles = leg.cobblestonesM ?? 0;
  const rough = leg.roughM ?? 0;
  const routeRough = route.roughM ?? 0;
  const fewerCobbles = route.cobblestonesM <= cobbles / 2 && cobbles - route.cobblestonesM >= MUCH_FEWER_M;
  const fewerRough = routeRough <= rough / 2 && rough - routeRough >= ROUGH_FEWER_M;
  if (!fewerCobbles && !fewerRough) return null;
  if (route.cobblestonesM - cobbles >= MUCH_FEWER_M || routeRough - rough >= ROUGH_FEWER_M) return null;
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

  const { elevationUpM: _up, elevationDownM: _down, cobblestonesM: _cobbles, roughM: _rough, ...rest } = leg;
  const replaced: Leg = {
    ...rest,
    startTime: iso(startMs),
    endTime: iso(endMs),
    durationSec,
    distanceM: route.lengthM,
    geometry,
    steps: route.steps,
    ...(route.cobblestonesM > 0 ? { cobblestonesM: route.cobblestonesM } : {}),
    ...(routeRough > 0 ? { roughM: routeRough } : {}),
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
    fewerCobbles: { extraSec: durationTotal - itinerary.durationSec, ...(fewerCobbles ? {} : { rough: true as const }) },
  };
}

/** The options with the new one right after the one it comes from. */
export function insertAfter(itineraries: Itinerary[], index: number, option: Itinerary): Itinerary[] {
  return [...itineraries.slice(0, index + 1), option, ...itineraries.slice(index + 1)];
}

/** The card's note on a way round: "Fewer cobblestones · +1 min · 350 m cobblestones", or the rough ways' words. */
export function roundNote(it: Itinerary): string | null {
  if (!it.fewerCobbles) return null;
  const extra = extraText(it.fewerCobbles.extraSec);
  if (it.fewerCobbles.rough) return `${ROUGH_ROUND_NOTE} · ${extra}`;
  const cobbles = itineraryCobblesM(it);
  return `Fewer cobblestones · ${extra} · ${cobbles < 50 ? "under 50 m" : cobblesText(cobbles)} cobblestones`;
}

/** "+2 min", or "same time" when it takes no longer. */
export function extraText(extraSec: number): string {
  const min = Math.round(extraSec / 60);
  return min <= 0 ? "same time" : `+${min} min`;
}
