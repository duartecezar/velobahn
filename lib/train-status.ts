// Is the rider's train cancelled? Transitous marks only some cancellations (4 of 18 S-Bahn ones
// the BVG showed in a sample on 2026-11-08), so the BVG's own departure boards are asked too,
// through our server: on Start for the first train, and once near the boarding station for
// each train. This file is the part without network: finding our train among the BVG's
// departures, and when to ask.

import type { Leg } from "./contract";
import { platformOf } from "./platform";
import { noticesOf, type TrainNotice } from "./train-notices";
import { STATION_LENGTH_M, type Progress, type Track } from "./trip";

/** Whether the train runs: "unknown" whenever the BVG can't say. */
export type TrainStatus = "cancelled" | "running" | "unknown";

/** What /api/train-status answers: the status, and the platform when the BVG's board gives one. */
export interface TrainCheck {
  status: TrainStatus;
  /** The platform now, e.g. "2". */
  platform?: string;
  /** The timetable's platform, when it differs: the train was moved. */
  plannedPlatform?: string;
  /** The BVG's warnings for this train at this stop (lib/train-notices.ts), when there are any. */
  notices?: TrainNotice[];
  /**
   * Our train isn't on the board, but a replacement bus named like its line is, around its minute
   * (v0.7.1): works close the track, and a bus runs instead. The status stays "unknown", with no
   * platform: a bus is never taken for our train, whether it runs or from where.
   */
  replacementBus?: true;
}

/** The parts of a BVG departure (v6.bvg.transport.rest, /stops/:id/departures) read here. */
export interface BvgDeparture {
  line?: { name?: string | null; product?: string | null } | null;
  direction?: string | null;
  plannedWhen?: string | null;
  cancelled?: boolean;
  platform?: string | null;
  plannedPlatform?: string | null;
  /** Asked with remarks=true: warnings, hints and status notes (lib/train-notices.ts). */
  remarks?: unknown;
}

/** The parts of a BVG stop (/locations/nearby) read here. */
export interface BvgStop {
  type?: string;
  id?: string;
  name?: string;
  distance?: number;
  products?: Record<string, boolean>;
}

/** Our planned departure and the BVG's must be this close to be the same train. */
const SAME_TIME_MS = 90_000;
/**
 * A replacement bus this close to our planned minute stands in for our train: the buses keep
 * their own timetable, every few minutes, and the board is asked five minutes either side.
 */
const REPLACEMENT_TIME_MS = 5 * 60_000;
/** The BVG's hint code on a departure that is a "Train replacement bus". */
const REPLACEMENT_HINT = "EV";
/** Ask when the rider is this close to the boarding station, along the route. */
export const CHECK_NEAR_M = 500;
/** A train that left this long ago by the timetable isn't worth asking about any more. */
const TOO_LATE_MS = 2 * 60_000;

/** The BVG's product for a Transitous mode; null for modes the BVG boards don't cover. */
export function bvgProduct(transitMode: string | undefined): string | null {
  switch (transitMode) {
    case "SUBURBAN":
      return "suburban";
    case "SUBWAY":
      return "subway";
    case "TRAM":
      return "tram";
    case "BUS":
      return "bus";
    case "FERRY":
      return "ferry";
    case "REGIONAL_RAIL":
    case "REGIONAL_FAST_RAIL":
      return "regional";
    default:
      return null;
  }
}

/** A line name without spacing or case differences, shared by the board and trip checks. */
export const lineKey = (name: string) => name.replace(/\s+/g, "").toUpperCase();

/**
 * A station or direction name reduced to what both sides agree on: "S Gesundbrunnen Bhf (Berlin)",
 * "S Gesundbrunnen" and "Gesundbrunnen" all become "gesundbrunnen".
 */
export function placeKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\(berlin\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\b(s\+u|s|u)\b(?=\s)/g, " ")
    .replace(/\b(bhf|bahnhof)\b\.?/g, " ")
    .replace(/hauptbahnhof/g, "hbf")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Whether two directions name the same end: equal, one inside the other, or a long word in common. */
export function sameDirection(a: string, b: string): boolean {
  const [x, y] = [placeKey(a), placeKey(b)];
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const words = (s: string) => new Set(s.split(" ").filter((w) => w.length >= 4));
  const wy = words(y);
  return [...words(x)].some((w) => wy.has(w));
}

/** The BVG stop for our boarding station: one serving our kind of train, by name if possible, else the nearest. */
export function pickStop(stops: BvgStop[], station: string, product: string): string | null {
  const serving = stops
    .filter((s) => (s.type === "stop" || s.type === "station") && typeof s.id === "string" && s.products?.[product])
    .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  const key = placeKey(station);
  const named = serving.find((s) => s.name && (placeKey(s.name) === key || placeKey(s.name).includes(key) || key.includes(placeKey(s.name))));
  return (named ?? serving[0])?.id ?? null;
}

/**
 * Our train among the BVG's departures: the same line, our kind of train, planned within 90
 * seconds of ours, and going our way. With no direction to compare, a single match will do; when
 * two trains of the line leave at once (both directions), only the one going our way counts. None
 * found is null: then the BVG can't tell us anything. Given our product, a departure of another
 * kind never counts: an S-Bahn's board also lists the buses that replace it, under its line's name.
 */
export function findOurTrain(
  departures: BvgDeparture[],
  ours: { line: string; plannedMs: number; headsign?: string; product?: string },
): BvgDeparture | null {
  const candidates = departures.filter((d) => {
    const planned = Date.parse(d.plannedWhen ?? "");
    if (ours.product && d.line?.product && d.line.product !== ours.product) return false;
    return d.line?.name && lineKey(d.line.name) === lineKey(ours.line) && Math.abs(planned - ours.plannedMs) <= SAME_TIME_MS;
  });
  if (!ours.headsign) return candidates.length === 1 ? candidates[0] : null;
  const ourWay = candidates.filter((d) => d.direction && sameDirection(d.direction, ours.headsign!));
  return ourWay.length === 1 ? ourWay[0] : null;
}

/**
 * What the BVG's board says about our train: whether it runs, from which platform, and, given
 * our kind of train and planned departure, the BVG's warnings for it.
 */
export function checkOf(ours: BvgDeparture | null, about?: { product: string; plannedMs: number }): TrainCheck {
  if (!ours) return { status: "unknown" };
  const platform = platformOf(ours.platform, ours.plannedPlatform);
  const notices = about ? noticesOf(ours.remarks, about.product, about.plannedMs) : [];
  return {
    status: ours.cancelled === true ? "cancelled" : "running",
    ...(platform ? { platform: platform.track } : {}),
    ...(platform?.was ? { plannedPlatform: platform.was } : {}),
    ...(notices.length > 0 ? { notices } : {}),
  };
}

/**
 * Whether a replacement bus runs for our line around our minute: a bus named like the line,
 * carrying the BVG's "Train replacement bus" hint (code EV), planned within five minutes of our
 * train. Either way: the works close the track in both directions, and a ring line's buses name
 * a station where its trains name the ring.
 */
export function replacementBusOf(departures: BvgDeparture[], ours: { line: string; plannedMs: number }): boolean {
  return departures.some((d) => {
    const planned = Date.parse(d.plannedWhen ?? "");
    return (
      d.line?.product === "bus" &&
      !!d.line.name &&
      lineKey(d.line.name) === lineKey(ours.line) &&
      Math.abs(planned - ours.plannedMs) <= REPLACEMENT_TIME_MS &&
      Array.isArray(d.remarks) &&
      (d.remarks as { type?: unknown; code?: unknown }[]).some((r) => r?.type === "hint" && r.code === REPLACEMENT_HINT)
    );
  });
}

/**
 * What the board says about our train: our train itself when it is there (checkOf); else, when
 * a bus replaces it, that and nothing more; else "unknown", as when the BVG can't say.
 */
export function boardCheck(departures: BvgDeparture[], ours: { line: string; plannedMs: number; headsign?: string; product: string }): TrainCheck {
  const train = findOurTrain(departures, ours);
  if (train) return checkOf(train, { product: ours.product, plannedMs: ours.plannedMs });
  return replacementBusOf(departures, ours) ? { status: "unknown", replacementBus: true } : { status: "unknown" };
}

/** One train of a trip, as asked about: its line and planned departure. */
export function trainKey(leg: Leg): string {
  return `${leg.lineName ?? ""}@${leg.scheduledStartTime ?? leg.startTime}`;
}

/** Whether the BVG can be asked about this leg at all. */
export function checkable(leg: Leg): boolean {
  return leg.mode === "TRANSIT" && !!leg.lineName && !leg.cancelled && bvgProduct(leg.transitMode) !== null;
}

/**
 * The train to ask the BVG about now, or null. Each train is asked about once: when the rider
 * is within 500 m of its boarding station (along the bike leg before it), or already standing
 * at it waiting. Never for a train that left more than two minutes ago, nor one already asked.
 */
export function trainCheckDue(track: Track, progress: Progress | null, nowMs: number, asked: ReadonlySet<string>): Leg | null {
  if (!progress) return null;
  const legs = track.legs.map((t) => t.leg);
  const here = legs[progress.legIndex];
  let train: Leg | undefined;
  if (here.mode === "TRANSIT") {
    // On the platform before departure; once moving, it's too late to matter.
    if (progress.alongM <= STATION_LENGTH_M && nowMs < Date.parse(here.startTime)) train = here;
  } else {
    const next = legs[progress.legIndex + 1];
    if (next?.mode === "TRANSIT" && progress.remainingLegM <= CHECK_NEAR_M) train = next;
  }
  if (!train || !checkable(train) || asked.has(trainKey(train))) return null;
  if (nowMs > Date.parse(train.startTime) + TOO_LATE_MS) return null;
  return train;
}
