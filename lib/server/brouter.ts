import "server-only";

import { dailyLimit } from "@/lib/daily-limit";
import type { BikeRoute, LatLon } from "@/lib/contract";
import { readBrouter } from "@/lib/fewer-cobbles";
import { USER_AGENT } from "@/lib/server/app";
import { NO_COBBLES_PROFILE } from "@/lib/server/data/no-cobbles-profile";

// BRouter's public server (brouter.de, run by its author, no formal terms of use; it logs IPs
// and route coordinates for two weeks): a bike route round the cobblestones, with our own
// profile, asked only for a bike leg with a lot of cobblestones or some rough ways (lib/rough-ways.ts),
// at most once per search; and
// the short piece from a bike leg to its station's elevator (lib/elevator-legs.ts), with
// BRouter's own trekking profile, only for a route card opened or a trip started. Each has its
// own daily limit. Any failure, delay or limit means no route, and the app carries on without it.

const BROUTER_URL = "https://brouter.de/brouter";
/**
 * Uploading the profile took about a second, a route in Berlin under one, until brouter.de slowed
 * down: 5 to 10 s on 2026-12-29, when every way round failed at 4 s (BUG-075).
 */
const TIMEOUT_MS = 12_000;
/**
 * brouter.de, overloaded, refuses a request at once with a 400 "operation killed by
 * thread-priority-watchdog" (2026-12-29, its own profiles too). Asked once more after this; refused
 * again, it counts as a failure (the back-off), never as a day's "no route".
 */
const BUSY = /thread-priority-watchdog/;
export const BUSY_RETRY_MS = 1500;
const ROUTE_TTL_MS = 3600_000;
/** brouter.de keeps an uploaded profile for a while; ours is sent again after this, or when refused. */
const PROFILE_TTL_MS = 6 * 3600_000;
/** Requests to brouter.de a day for ways round cobblestones (profile uploads included), and for elevators. */
const BROUTER_DAILY_LIMIT = 150;
export const ELEVATOR_DAILY_LIMIT = 100;
const MAX_CACHE_ENTRIES = 300;
/**
 * After brouter.de fails (a timeout, a network error, a 5xx, or a failed profile upload), neither a
 * way round nor an elevator piece is asked for this long (roadmap, 2026-12-17): an outage costs at most
 * one call per 2 min, not one or two per search, and a failure is never kept as a day's "no route".
 * In memory, as FaSta's back-off; an answer without a route isn't a failure.
 */
export const BROUTER_RETRY_AFTER_MS = 2 * 60_000;
/** A piece to an elevator is kept a day: the streets round a station seldom change. */
const ELEVATOR_TTL_MS = 24 * 3600_000;

const cache = new Map<string, { value: BikeRoute | null; expiresAt: number }>();
const elevatorCache = new Map<string, { value: BikeRoute | null; expiresAt: number }>();
const counter = dailyLimit({ call: BROUTER_DAILY_LIMIT, elevator: ELEVATOR_DAILY_LIMIT });
let profile: { id: string; until: number } | null = null;
/** When the ways round last failed. */
let failedAt = -Infinity;

/** brouter.de failing: nothing asked of it until BROUTER_RETRY_AFTER_MS has passed. */
function failed(why: unknown): null {
  failedAt = Date.now();
  console.warn(`[brouter] failing (${why}): no way round for ${BROUTER_RETRY_AFTER_MS / 60_000} min`);
  return null;
}

/** The answer; "failed" for a timeout or a network error; null past the day's limit. */
async function brouter(url: string, init?: RequestInit, kind: "call" | "elevator" = "call"): Promise<Response | "failed" | null> {
  const count = counter.take(kind);
  if (count === null) return null;
  console.info(`[brouter] ${kind === "call" ? "" : `${kind} `}call #${count} today (cache miss)`);
  try {
    return await fetch(url, {
      ...init,
      headers: { "User-Agent": USER_AGENT, ...init?.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return "failed";
  }
}

/** Our profile's id on brouter.de, uploaded when there is none yet or it may have gone. */
async function profileId(fresh: boolean): Promise<string | null> {
  if (!fresh && profile && profile.until > Date.now()) return profile.id;
  profile = null;
  const res = await brouter(`${BROUTER_URL}/profile`, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: NO_COBBLES_PROFILE,
  });
  if (res === null) return null;
  if (res === "failed" || res.status >= 500) return failed(`profile upload ${res === "failed" ? "" : res.status}`.trim());
  const answer = (await res.json().catch(() => null)) as { profileid?: unknown; error?: unknown } | null;
  if (!answer || answer.error || typeof answer.profileid !== "string" || !/^custom_\d+$/.test(answer.profileid)) {
    // Without our profile there is no way round to ask for: the same back-off.
    return failed(`profile upload refused: ${answer?.error ?? res.status}`);
  }
  profile = { id: answer.profileid, until: Date.now() + PROFILE_TTL_MS };
  return profile.id;
}

/** Whether a refused answer is brouter.de being overloaded, read from its text. */
async function busy(res: Response): Promise<boolean> {
  return res.status === 400 && BUSY.test(await res.text().catch(() => ""));
}

/** One request, asked once more after BUSY_RETRY_MS when brouter.de is overloaded; "busy" when it still is. */
async function brouterRetrying(url: string, kind: "call" | "elevator" = "call"): Promise<Response | "failed" | "busy" | null> {
  for (let attempt = 0; ; attempt++) {
    const res = await brouter(url, undefined, kind);
    if (res === null || res === "failed" || res.ok || !(await busy(res.clone()))) return res;
    if (attempt >= 1) return "busy";
    await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_MS));
  }
}

async function route(from: LatLon, to: LatLon, id: string): Promise<{ ok: boolean; failed?: true; route: BikeRoute | null }> {
  const params = new URLSearchParams({
    lonlats: `${from.lon.toFixed(6)},${from.lat.toFixed(6)}|${to.lon.toFixed(6)},${to.lat.toFixed(6)}`,
    profile: id,
    alternativeidx: "0",
    format: "geojson",
    // Voice hints mark the turns; the app words them itself, as for Transitous' routes.
    timode: "2",
  });
  const res = await brouterRetrying(`${BROUTER_URL}?${params}`);
  if (res === "failed" || res === "busy" || (res && res.status >= 500)) return { ok: false, failed: true, route: null };
  if (!res?.ok) return { ok: false, route: null };
  return { ok: true, route: readBrouter(await res.json().catch(() => null)) };
}

/** The ride from `from` to `to` round the cobblestones, or null. */
export async function bikeRoute(from: LatLon, to: LatLon): Promise<BikeRoute | null> {
  const key = `${from.lat.toFixed(5)},${from.lon.toFixed(5)}>${to.lat.toFixed(5)},${to.lon.toFixed(5)}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  if (Date.now() - failedAt < BROUTER_RETRY_AFTER_MS) return null;

  const known = profile !== null && profile.until > Date.now();
  let id = await profileId(false);
  if (!id) return null;
  let answer = await route(from, to, id);
  if (answer.failed) return failed("route");
  // A refused route with a profile uploaded earlier: it may be gone from the server. Once more, fresh.
  if (!answer.ok && known) {
    id = await profileId(true);
    if (!id) return null;
    answer = await route(from, to, id);
    if (answer.failed) return failed("route");
  }
  if (!answer.ok) return null;
  cache.delete(key);
  cache.set(key, { value: answer.route, expiresAt: Date.now() + ROUTE_TTL_MS });
  while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
  return answer.route;
}

/**
 * The short ride from a bike leg's line to its station's elevator (or from the elevator back to the
 * line), with BRouter's trekking profile; null on any trouble or past the day's 100. Kept a day per
 * pair of points, answers without a route too, so a failing pair isn't asked again all day.
 */
export async function elevatorRoute(from: LatLon, to: LatLon): Promise<BikeRoute | null> {
  const key = `${from.lat.toFixed(5)},${from.lon.toFixed(5)}>${to.lat.toFixed(5)},${to.lon.toFixed(5)}`;
  const hit = elevatorCache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  if (Date.now() - failedAt < BROUTER_RETRY_AFTER_MS) return null;
  const params = new URLSearchParams({
    lonlats: `${from.lon.toFixed(6)},${from.lat.toFixed(6)}|${to.lon.toFixed(6)},${to.lat.toFixed(6)}`,
    profile: "trekking",
    alternativeidx: "0",
    format: "geojson",
    timode: "2",
  });
  const res = await brouterRetrying(`${BROUTER_URL}?${params}`, "elevator");
  if (!res) return null;
  // A failure isn't BRouter's "no route": not kept for the day, and the same pause as the ways round.
  // brouter.de overloaded neither (BUG-075): before, its 400 was kept a day as "no piece".
  if (res === "failed" || res === "busy" || res.status >= 500) return failed(`elevator piece ${typeof res === "string" ? res : res.status}`);
  const value = res.ok ? readBrouter(await res.json().catch(() => null)) : null;
  elevatorCache.delete(key);
  elevatorCache.set(key, { value, expiresAt: Date.now() + ELEVATOR_TTL_MS });
  while (elevatorCache.size > MAX_CACHE_ENTRIES) elevatorCache.delete(elevatorCache.keys().next().value as string);
  return value;
}
