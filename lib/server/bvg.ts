import "server-only";

import { USER_AGENT } from "@/lib/server/app";
import { findOurTrain, pickStop, type BvgDeparture, type BvgStop, type TrainStatus } from "@/lib/train-status";

// The BVG's departure boards through v6.bvg.transport.rest, run by volunteers with no
// guarantee (docs/decisions.md §10): any failure or delay means "unknown", and the app
// carries on as without it.

const BVG_BASE_URL = "https://v6.bvg.transport.rest";
/** Under the 4 s the phone waits: two requests at most, the stop usually from the cache. */
const TIMEOUT_MS = 1800;
/** A station's stop id doesn't change: kept a day. */
const STOP_TTL_MS = 24 * 3600_000;
const DEPARTURES_TTL_MS = 60_000;
/** Requests to the BVG a day: a check is one or two, on Start and once per train near the station. */
const BVG_DAILY_LIMIT = 300;
const MAX_CACHE_ENTRIES = 500;

const cache = new Map<string, { value: unknown; expiresAt: number }>();
const counter = { day: "", count: 0 };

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

/** Null on any failure, a timeout or the daily limit. */
async function bvg(path: string): Promise<unknown | null> {
  const today = new Date().toISOString().slice(0, 10);
  if (counter.day !== today) Object.assign(counter, { day: today, count: 0 });
  if (counter.count >= BVG_DAILY_LIMIT) return null;
  counter.count += 1;
  console.info(`[bvg] call #${counter.count} today (cache miss)`);
  try {
    const res = await fetch(`${BVG_BASE_URL}${path}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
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

async function stopId(q: TrainStatusQuery): Promise<string | null> {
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
  const stops = await bvg(`/locations/nearby?${params}`);
  if (!Array.isArray(stops)) return null;
  const id = pickStop(stops as BvgStop[], q.station, q.product);
  keep(key, id, STOP_TTL_MS);
  return id;
}

const PRODUCTS = ["suburban", "subway", "tram", "bus", "ferry", "express", "regional"];

/** Whether our train runs, by the BVG's departure board for its station. */
export async function trainStatus(q: TrainStatusQuery): Promise<TrainStatus> {
  const planned = Date.parse(q.time);
  const id = await stopId(q);
  if (!id) return "unknown";
  // Five minutes either side of the planned minute, only our kind of train.
  const when = new Date(planned - 5 * 60_000);
  when.setUTCSeconds(0, 0);
  const key = `departures:${id}:${q.product}:${when.toISOString()}`;
  let list = cached<BvgDeparture[]>(key);
  if (!list) {
    const params = new URLSearchParams({
      when: when.toISOString(),
      duration: "11",
      results: "100",
      remarks: "false",
      language: "en",
      ...Object.fromEntries(PRODUCTS.map((p) => [p, String(p === q.product)])),
    });
    const body = (await bvg(`/stops/${encodeURIComponent(id)}/departures?${params}`)) as { departures?: unknown } | null;
    if (!Array.isArray(body?.departures)) return "unknown";
    list = body.departures as BvgDeparture[];
    keep(key, list, DEPARTURES_TTL_MS);
  }
  const ours = findOurTrain(list, { line: q.line, plannedMs: planned, headsign: q.headsign });
  if (!ours) return "unknown";
  return ours.cancelled === true ? "cancelled" : "running";
}
