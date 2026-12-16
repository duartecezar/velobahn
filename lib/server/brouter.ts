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
/** Uploading the profile takes about a second, a route in Berlin under one. */
const TIMEOUT_MS = 4000;
const ROUTE_TTL_MS = 3600_000;
/** brouter.de keeps an uploaded profile for a while; ours is sent again after this, or when refused. */
const PROFILE_TTL_MS = 6 * 3600_000;
/** Requests to brouter.de a day for ways round cobblestones (profile uploads included), and for elevators. */
const BROUTER_DAILY_LIMIT = 150;
export const ELEVATOR_DAILY_LIMIT = 100;
const MAX_CACHE_ENTRIES = 300;
/** A piece to an elevator is kept a day: the streets round a station seldom change. */
const ELEVATOR_TTL_MS = 24 * 3600_000;

const cache = new Map<string, { value: BikeRoute | null; expiresAt: number }>();
const elevatorCache = new Map<string, { value: BikeRoute | null; expiresAt: number }>();
const counter = dailyLimit({ call: BROUTER_DAILY_LIMIT, elevator: ELEVATOR_DAILY_LIMIT });
let profile: { id: string; until: number } | null = null;

async function brouter(url: string, init?: RequestInit, kind: "call" | "elevator" = "call"): Promise<Response | null> {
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
    return null;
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
  const answer = (await res?.json().catch(() => null)) as { profileid?: unknown; error?: unknown } | null;
  if (!answer || answer.error || typeof answer.profileid !== "string" || !/^custom_\d+$/.test(answer.profileid)) {
    console.warn("[brouter] profile upload failed", answer?.error ?? res?.status);
    return null;
  }
  profile = { id: answer.profileid, until: Date.now() + PROFILE_TTL_MS };
  return profile.id;
}

async function route(from: LatLon, to: LatLon, id: string): Promise<{ ok: boolean; route: BikeRoute | null }> {
  const params = new URLSearchParams({
    lonlats: `${from.lon.toFixed(6)},${from.lat.toFixed(6)}|${to.lon.toFixed(6)},${to.lat.toFixed(6)}`,
    profile: id,
    alternativeidx: "0",
    format: "geojson",
    // Voice hints mark the turns; the app words them itself, as for Transitous' routes.
    timode: "2",
  });
  const res = await brouter(`${BROUTER_URL}?${params}`);
  if (!res?.ok) return { ok: false, route: null };
  return { ok: true, route: readBrouter(await res.json().catch(() => null)) };
}

/** The ride from `from` to `to` round the cobblestones, or null. */
export async function bikeRoute(from: LatLon, to: LatLon): Promise<BikeRoute | null> {
  const key = `${from.lat.toFixed(5)},${from.lon.toFixed(5)}>${to.lat.toFixed(5)},${to.lon.toFixed(5)}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const known = profile !== null && profile.until > Date.now();
  let id = await profileId(false);
  if (!id) return null;
  let answer = await route(from, to, id);
  // A refused route with a profile uploaded earlier: it may be gone from the server. Once more, fresh.
  if (!answer.ok && known) {
    id = await profileId(true);
    if (!id) return null;
    answer = await route(from, to, id);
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
  const params = new URLSearchParams({
    lonlats: `${from.lon.toFixed(6)},${from.lat.toFixed(6)}|${to.lon.toFixed(6)},${to.lat.toFixed(6)}`,
    profile: "trekking",
    alternativeidx: "0",
    format: "geojson",
    timode: "2",
  });
  const res = await brouter(`${BROUTER_URL}?${params}`, undefined, "elevator");
  if (!res) return null;
  const value = res.ok ? readBrouter(await res.json().catch(() => null)) : null;
  elevatorCache.delete(key);
  elevatorCache.set(key, { value, expiresAt: Date.now() + ELEVATOR_TTL_MS });
  while (elevatorCache.size > MAX_CACHE_ENTRIES) elevatorCache.delete(elevatorCache.keys().next().value as string);
  return value;
}
