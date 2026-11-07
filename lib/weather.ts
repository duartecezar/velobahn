// The weather where the rider is, from Open-Meteo (free for non-commercial use, CC BY 4.0).
// Called from the browser; the position is rounded to about 1 km first, so an exact
// position never leaves the phone, and each answer is kept for 30 minutes.

const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
export const WEATHER_TTL_MS = 30 * 60_000;
/** "The next hours": the chance of rain or snow is the highest over this many. */
const HOURS_AHEAD = 3;

export interface Weather {
  temperatureC: number;
  /** The highest chance of precipitation in the next hours, 0–100. */
  chance: number;
  /** Snow when it is forecast, or when it is freezing; otherwise rain. */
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

export function weatherUrl(lat: number, lon: number): string {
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
    kind: snow || temperature <= 0 ? "snow" : "rain",
  };
}

/** The weather near (lat, lon): from the store if it is recent, otherwise one Open-Meteo call. Null on any failure. */
export async function getWeather(
  lat: number,
  lon: number,
  { store, nowMs = Date.now(), fetcher = fetch }: { store: WeatherStore; nowMs?: number; fetcher?: typeof fetch },
): Promise<Weather | null> {
  const cached = cachedWeather(store, lat, lon, nowMs);
  if (cached) return cached;
  try {
    const res = await fetcher(weatherUrl(lat, lon));
    if (!res.ok) return null;
    const weather = parseWeather(await res.json());
    if (weather) store.set(keyOf(lat, lon), JSON.stringify({ atMs: nowMs, weather } satisfies Entry));
    return weather;
  } catch {
    return null;
  }
}
