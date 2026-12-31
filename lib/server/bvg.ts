import "server-only";

import type { OtherTrain } from "@/lib/contract";
import { dailyLimit } from "@/lib/daily-limit";
import { OTHER_TRAIN_PRODUCTS, otherTrainsOf, type BvgJourney } from "@/lib/other-trains";
import { USER_AGENT } from "@/lib/server/app";
import { boardCheck, pickStop, type BvgDeparture, type BvgStop, type TrainCheck } from "@/lib/train-status";

// The BVG's departure boards through v6.bvg.transport.rest, run by volunteers with no
// guarantee (docs/decisions.md §10): any failure or delay means "unknown", and the app
// carries on as without it.

const BVG_BASE_URL = "https://v6.bvg.transport.rest";
/** Under the 4 s the phone waits: two requests at most, the stop usually from the cache. */
const TIMEOUT_MS = 1800;
/** A station's stop id doesn't change: kept a day. */
const STOP_TTL_MS = 24 * 3600_000;
const DEPARTURES_TTL_MS = 60_000;
/**
 * Requests to the BVG a day, per purpose. "check": whether the train runs, one or two per
 * check, on Start and once per train near the station. "platform": the platform of a train
 * leg Transitous has none for, when its route card is opened. "others": the other trains to
 * a train leg's get-off station, when the leg is opened (one journey search, and each station
 * looked up once a day).
 */
export const BVG_DAILY_LIMITS = { check: 300, platform: 200, others: 200 };
export type BvgPurpose = keyof typeof BVG_DAILY_LIMITS;
/** An opened card's platform, kept this long: closing and opening the card asks nothing. */
const PLATFORM_TTL_MS = 2 * 60_000;
/** A journey search takes the BVG 4 to 9 seconds (2026-11-20); nothing waits on it, so it may. */
const JOURNEYS_TIMEOUT_MS = 9000;
/** An opened leg's other trains, kept this long. */
const OTHERS_TTL_MS = 2 * 60_000;
const MAX_CACHE_ENTRIES = 500;

const cache = new Map<string, { value: unknown; expiresAt: number }>();
const limit = dailyLimit(BVG_DAILY_LIMITS);

function cached<T>(key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry || entry.expiresAt <= Date.now()) return undefined;
  return entry.value as T;
}

function keep(key: string, value: unknown, ttlMs: number) {
  cache.delete(key);
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
}

/** Null on any failure, a timeout or the purpose's daily limit. */
async function bvg(path: string, purpose: BvgPurpose, timeoutMs = TIMEOUT_MS): Promise<unknown | null> {
  const number = limit.take(purpose);
  if (number === null) return null;
  console.info(`[bvg] ${purpose} call #${number} today (cache miss)`);
  try {
    const res = await fetch(`${BVG_BASE_URL}${path}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

export interface TrainStatusQuery {
  lat: number;
  lon: number;
  /** Our name for the boarding station, to pick the right BVG stop. */
  station: string;
  line: string;
  /** The planned departure, ISO 8601. */
  time: string;
  headsign?: string;
  /** The BVG product: "suburban", "subway", … */
  product: string;
}

async function stopId(q: Pick<TrainStatusQuery, "lat" | "lon" | "station" | "product">, purpose: BvgPurpose): Promise<string | null> {
  const key = `stop:${q.lat.toFixed(4)},${q.lon.toFixed(4)}:${q.product}`;
  const known = cached<string | null>(key);
  if (known !== undefined) return known;
  const params = new URLSearchParams({
    latitude: String(q.lat),
    longitude: String(q.lon),
    results: "8",
    distance: "400",
    stops: "true",
    poi: "false",
    linesOfStops: "false",
    language: "en",
  });
  const stops = await bvg(`/locations/nearby?${params}`, purpose);
  if (!Array.isArray(stops)) return null;
  const id = pickStop(stops as BvgStop[], q.station, q.product);
  keep(key, id, STOP_TTL_MS);
  return id;
}

const PRODUCTS = ["suburban", "subway", "tram", "bus", "ferry", "express", "regional"];
/**
 * The kinds of train whose board is asked with its buses too, for the buses that replace them
 * during works (v0.7.1, lib/train-status.ts): the same request, a little more to download.
 */
const WITH_REPLACEMENT_BUS = new Set(["suburban"]);

/**
 * Whether our train runs, from which platform, the BVG's warnings for it, and whether a bus
 * replaces it, by its station's departure board.
 */
export async function trainStatus(q: TrainStatusQuery, purpose: BvgPurpose = "check"): Promise<TrainCheck> {
  const planned = Date.parse(q.time);
  const id = await stopId(q, purpose);
  if (!id) return { status: "unknown" };
  const platformKey = `platform:${id}:${q.line}:${q.time}:${q.headsign ?? ""}`;
  if (purpose === "platform") {
    const known = cached<TrainCheck>(platformKey);
    if (known) return known;
  }
  // Five minutes either side of the planned minute, only our kind of train.
  const when = new Date(planned - 5 * 60_000);
  when.setUTCSeconds(0, 0);
  const withBus = WITH_REPLACEMENT_BUS.has(q.product);
  // "+bus": a board asked without the buses is never taken for one with them, nor the other way.
  const key = `departures:${id}:${q.product}${withBus ? "+bus" : ""}:${when.toISOString()}`;
  let list = cached<BvgDeparture[]>(key);
  if (!list) {
    const params = new URLSearchParams({
      when: when.toISOString(),
      duration: "11",
      results: "100",
      // The BVG's warnings for our train (lib/train-notices.ts), and the hint that marks a
      // replacement bus: about 5% more to download, no call more. Both purposes ask the same, so
      // they keep sharing the cache key.
      remarks: "true",
      language: "en",
      ...Object.fromEntries(PRODUCTS.map((p) => [p, String(p === q.product || (withBus && p === "bus"))])),
    });
    const body = (await bvg(`/stops/${encodeURIComponent(id)}/departures?${params}`, purpose)) as { departures?: unknown } | null;
    if (!Array.isArray(body?.departures)) return { status: "unknown" };
    list = body.departures as BvgDeparture[];
    keep(key, list, DEPARTURES_TTL_MS);
  }
  const check = boardCheck(list, { line: q.line, plannedMs: planned, headsign: q.headsign, product: q.product });
  if (purpose === "platform") keep(platformKey, check, PLATFORM_TTL_MS);
  return check;
}

export interface OtherTrainsQuery {
  from: { lat: number; lon: number; station: string };
  to: { lat: number; lon: number; station: string };
  /** From when, ISO 8601. */
  time: string;
  /** Our train's BVG product, to find the two stations. */
  product: string;
}

/**
 * The other trains from the boarding station to the get-off station with no change of train,
 * by one BVG journey search. Empty on any failure, a timeout or the day's limit.
 */
export async function otherTrains(q: OtherTrainsQuery): Promise<OtherTrain[]> {
  const from = await stopId({ ...q.from, product: q.product }, "others");
  const to = from ? await stopId({ ...q.to, product: q.product }, "others") : null;
  if (!from || !to || from === to) return [];
  const when = new Date(Date.parse(q.time));
  when.setUTCSeconds(0, 0);
  const key = `journeys:${from}:${to}:${when.toISOString()}`;
  let journeys = cached<BvgJourney[]>(key);
  if (!journeys) {
    const params = new URLSearchParams({
      from,
      to,
      departure: when.toISOString(),
      transfers: "0",
      results: "12",
      startWithWalking: "false",
      stopovers: "false",
      remarks: "false",
      language: "en",
      ...Object.fromEntries(PRODUCTS.map((p) => [p, String(OTHER_TRAIN_PRODUCTS.includes(p))])),
    });
    const body = (await bvg(`/journeys?${params}`, "others", JOURNEYS_TIMEOUT_MS)) as { journeys?: unknown } | null;
    if (!Array.isArray(body?.journeys)) return [];
    journeys = body.journeys as BvgJourney[];
    keep(key, journeys, OTHERS_TTL_MS);
  }
  return otherTrainsOf(journeys);
}
