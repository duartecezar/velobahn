import "server-only";

import type { BikeRoute, LatLon } from "@/lib/contract";
import { readBrouter } from "@/lib/fewer-cobbles";
import { USER_AGENT } from "@/lib/server/app";
import { NO_COBBLES_PROFILE } from "@/lib/server/data/no-cobbles-profile";

// BRouter's public server (brouter.de, run by its author, no formal terms of use; it logs IPs
// and route coordinates for two weeks): a bike route round the cobblestones, with our own
// profile. Asked only for a bike leg with a lot of cobblestones, at most once per search.
// Any failure, delay or the daily limit means no route, and the app carries on without it.

const BROUTER_URL = "https://brouter.de/brouter";
/** Uploading the profile takes about a second, a route in Berlin under one. */
const TIMEOUT_MS = 4000;
const ROUTE_TTL_MS = 3600_000;
/** brouter.de keeps an uploaded profile for a while; ours is sent again after this, or when refused. */
const PROFILE_TTL_MS = 6 * 3600_000;
/** Requests to brouter.de a day, profile uploads included. */
const BROUTER_DAILY_LIMIT = 150;
const MAX_CACHE_ENTRIES = 300;

const cache = new Map<string, { value: BikeRoute | null; expiresAt: number }>();
const counter = { day: "", count: 0 };
let profile: { id: string; until: number } | null = null;

function mayCall(): boolean {
  const today = new Date().toISOString().slice(0, 10);
  if (counter.day !== today) Object.assign(counter, { day: today, count: 0 });
  if (counter.count >= BROUTER_DAILY_LIMIT) return false;
  counter.count += 1;
  return true;
}

async function brouter(url: string, init?: RequestInit): Promise<Response | null> {
  if (!mayCall()) return null;
  console.info(`[brouter] call #${counter.count} today (cache miss)`);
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
