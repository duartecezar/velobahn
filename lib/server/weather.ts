import "server-only";

import { USER_AGENT } from "@/lib/server/app";
import { openMeteoUrl, parseWeather, roundCoord, WEATHER_TTL_MS, type Weather } from "@/lib/weather";

const TIMEOUT_MS = 10_000;
const MAX_CACHE_ENTRIES = 500;
/** Far below Open-Meteo's 10,000 a day: one cell costs at most 48 calls a day at 30 minutes each. */
const WEATHER_DAILY_LIMIT = 1_000;

const cache = new Map<string, { weather: Weather; expiresAt: number }>();
const counter = { day: "", count: 0 };

export class WeatherLimitError extends Error {}

/** The weather in the rounded cell around (lat, lon), from the cache or one Open-Meteo call. Null if Open-Meteo fails. */
export async function weatherAt(lat: number, lon: number): Promise<Weather | null> {
  const [cellLat, cellLon] = [roundCoord(lat), roundCoord(lon)];
  const key = `${cellLat.toFixed(2)},${cellLon.toFixed(2)}`;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.weather;

  const today = new Date().toISOString().slice(0, 10);
  if (counter.day !== today) Object.assign(counter, { day: today, count: 0 });
  if (counter.count >= WEATHER_DAILY_LIMIT) throw new WeatherLimitError("Daily weather limit reached");
  counter.count += 1;
  console.info(`[open-meteo] call #${counter.count} today (cache miss)`);

  try {
    const res = await fetch(openMeteoUrl(cellLat, cellLon), {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const weather = parseWeather(await res.json());
    if (!weather) return null;
    cache.delete(key);
    cache.set(key, { weather, expiresAt: Date.now() + WEATHER_TTL_MS });
    while (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string);
    return weather;
  } catch {
    return null;
  }
}
