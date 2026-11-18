// The weather where the rider is, from Open-Meteo (free for non-commercial use, CC BY 4.0),
// through our own /api/weather (docs/decisions.md, P10): the browser rounds the position to
// about 1 km, the server rounds it again and is the only one to call Open-Meteo, so neither an
// exact position nor the phone's address reaches it. Answers are kept 30 minutes on both sides.

const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
export const WEATHER_TTL_MS = 30 * 60_000;
/** "The next hours": the chance of rain or snow is the highest over this many. */
const HOURS_AHEAD = 3;
/** Below this chance the chip shows only the temperature (the owner's rule). */
export const SHOW_CHANCE_FROM = 20;

export interface Weather {
  temperatureC: number;
  /** The highest chance of precipitation in the next hours, 0–100. */
  chance: number;
  /** Snow only when snow is forecast in the next hours; otherwise rain. */
  kind: "rain" | "snow";
}

/** About 1 km: two decimals of a degree. */
export function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Where answers are kept: memory and the browser's storage in the app, a plain map in tests. */
export interface WeatherStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

interface Entry {
  atMs: number;
  weather: Weather;
}

const keyOf = (lat: number, lon: number) => `bike.weather:${roundCoord(lat).toFixed(2)},${roundCoord(lon).toFixed(2)}`;

export function cachedWeather(store: WeatherStore, lat: number, lon: number, nowMs: number): Weather | null {
  try {
    const entry = JSON.parse(store.get(keyOf(lat, lon)) ?? "null") as Entry | null;
    return entry && nowMs - entry.atMs < WEATHER_TTL_MS ? entry.weather : null;
  } catch {
    return null;
  }
}

/** Our own route, as the browser calls it. */
export function apiWeatherUrl(lat: number, lon: number): string {
  return `/api/weather?${new URLSearchParams({ lat: roundCoord(lat).toFixed(2), lon: roundCoord(lon).toFixed(2) })}`;
}

/** Open-Meteo, as the server calls it, rounding once more: the client is never trusted with it. */
export function openMeteoUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    latitude: roundCoord(lat).toFixed(2),
    longitude: roundCoord(lon).toFixed(2),
    current: "temperature_2m",
    hourly: "precipitation_probability,snowfall",
    forecast_hours: String(HOURS_AHEAD),
    timezone: "UTC",
  });
  return `${OPEN_METEO}?${params}`;
}

/** The parts of an Open-Meteo answer the chip shows, or null if they aren't there. */
export function parseWeather(raw: unknown): Weather | null {
  const data = raw as {
    current?: { temperature_2m?: unknown };
    hourly?: { precipitation_probability?: unknown; snowfall?: unknown };
  };
  const temperature = data?.current?.temperature_2m;
  if (typeof temperature !== "number") return null;
  const numbers = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : []);
  const chances = numbers(data.hourly?.precipitation_probability);
  const snow = numbers(data.hourly?.snowfall).some((cm) => cm > 0);
  return {
    temperatureC: temperature,
    chance: chances.length > 0 ? Math.max(...chances) : 0,
    kind: snow ? "snow" : "rain",
  };
}

/** The chip's second line, "40% rain" or "40% snow", or null when the chance is too small to mention. */
export function chanceText(weather: Weather): string | null {
  return weather.chance >= SHOW_CHANCE_FROM ? `${weather.chance}% ${weather.kind}` : null;
}

/** The weather near (lat, lon): from the store if it is recent, otherwise one call to /api/weather. Null on any failure. */
export async function getWeather(
  lat: number,
  lon: number,
  { store, nowMs = Date.now(), fetcher = fetch }: { store: WeatherStore; nowMs?: number; fetcher?: typeof fetch },
): Promise<Weather | null> {
  const cached = cachedWeather(store, lat, lon, nowMs);
  if (cached) return cached;
  try {
    const res = await fetcher(apiWeatherUrl(lat, lon));
    if (!res.ok) return null;
    const weather = ((await res.json()) as { weather?: Weather | null }).weather ?? null;
    if (weather) store.set(keyOf(lat, lon), JSON.stringify({ atMs: nowMs, weather } satisfies Entry));
    return weather;
  } catch {
    return null;
  }
}
