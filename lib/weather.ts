// The weather where the rider is, from Open-Meteo (free for non-commercial use, CC BY 4.0),
// through our own /api/weather (docs/decisions.md, P10): the browser rounds the position to
// about 1 km, the server rounds it again and is the only one to call Open-Meteo, so neither an
// exact position nor the phone's address reaches it. Answers are kept 30 minutes on both sides.

const OPEN_METEO = "https://api.open-meteo.com/v1/forecast";
export const WEATHER_TTL_MS = 30 * 60_000;
/** "The next hours": the chance of rain or snow is the highest over this many. */
const HOURS_AHEAD = 3;
/** The hours in the sheet: the current one ("Now") and the next 12. */
const SHEET_HOURS = 13;
/** Below this chance the chip shows only the temperature (the owner's rule); the sheet too, hour by hour. */
export const SHOW_CHANCE_FROM = 20;
const HOUR_MS = 3600_000;

export interface HourForecast {
  /** The start of the hour, ISO 8601 in UTC. */
  time: string;
  temperatureC: number;
  /** WMO weather code, as Open-Meteo gives it; null when missing. */
  code: number | null;
  isDay: boolean;
  /** Chance of precipitation in this hour, 0–100. */
  chance: number;
}

export interface Weather {
  temperatureC: number;
  /** The highest chance of precipitation in the next hours, 0–100. */
  chance: number;
  /** Snow only when snow is forecast in the next hours; otherwise rain. */
  kind: "rain" | "snow";
  /** Now: WMO weather code (null when missing) and whether it is day. */
  code: number | null;
  isDay: boolean;
  /** From the current hour on, 13 at most, for the sheet. */
  hours: HourForecast[];
  /** Sunrises and sunsets within those hours, ISO 8601 in UTC. */
  sun: { time: string; kind: "sunrise" | "sunset" }[];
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

// v2: answers kept before the sheet have no hours.
const keyOf = (lat: number, lon: number) => `bike.weather.v2:${roundCoord(lat).toFixed(2)},${roundCoord(lon).toFixed(2)}`;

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
    current: "temperature_2m,weather_code,is_day",
    hourly: "temperature_2m,weather_code,is_day,precipitation_probability,snowfall",
    daily: "sunrise,sunset",
    forecast_hours: String(SHEET_HOURS),
    // Today and tomorrow: a sunrise early tomorrow can fall within the 13 hours.
    forecast_days: "2",
    timezone: "UTC",
  });
  return `${OPEN_METEO}?${params}`;
}

/** Open-Meteo's times, asked for in UTC, come without a zone: "2026-11-23T15:03". */
const utcIso = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const ms = Date.parse(`${v}Z`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};

/** The parts of an Open-Meteo answer the chip and the sheet show, or null if the temperature isn't there. */
export function parseWeather(raw: unknown): Weather | null {
  const data = raw as {
    current?: { temperature_2m?: unknown; weather_code?: unknown; is_day?: unknown };
    hourly?: Record<string, unknown>;
    daily?: { sunrise?: unknown; sunset?: unknown };
  };
  const temperature = data?.current?.temperature_2m;
  if (typeof temperature !== "number") return null;
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const hourly = data.hourly ?? {};
  const hours = list(hourly.time).flatMap((t, i): HourForecast[] => {
    const time = utcIso(t);
    const temperatureC = number(list(hourly.temperature_2m)[i]);
    if (!time || temperatureC === null) return [];
    const code = number(list(hourly.weather_code)[i]);
    return [
      { time, temperatureC, code, isDay: list(hourly.is_day)[i] !== 0, chance: number(list(hourly.precipitation_probability)[i]) ?? 0 },
    ];
  });
  // The chip's chance and kind, over the first hours as before.
  const firstHours = (v: unknown) =>
    list(v)
      .slice(0, HOURS_AHEAD)
      .map(number)
      .filter((x): x is number => x !== null);
  const chances = firstHours(hourly.precipitation_probability);
  const snow = firstHours(hourly.snowfall).some((cm) => cm > 0);
  // Only the sunrises and sunsets the sheet can show.
  const fromMs = hours.length > 0 ? Date.parse(hours[0].time) : 0;
  const toMs = hours.length > 0 ? Date.parse(hours[hours.length - 1].time) + HOUR_MS : 0;
  const sun = (["sunrise", "sunset"] as const)
    .flatMap((kind) => list(data.daily?.[kind]).map((t) => ({ time: utcIso(t), kind })))
    .filter(
      (e): e is { time: string; kind: "sunrise" | "sunset" } =>
        e.time !== null && Date.parse(e.time) >= fromMs && Date.parse(e.time) < toMs,
    )
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  return {
    temperatureC: temperature,
    chance: chances.length > 0 ? Math.max(...chances) : 0,
    kind: snow ? "snow" : "rain",
    code: number(data.current?.weather_code),
    isDay: data.current?.is_day !== 0,
    hours,
    sun,
  };
}

export interface WeatherIcon {
  emoji: string;
  /** Read out instead of the emoji. */
  label: string;
}

/** The phone's own emoji for a WMO weather code (Open-Meteo's weather_code), by day or night; null for a code it doesn't know. */
export function weatherIcon(code: number | null, isDay: boolean): WeatherIcon | null {
  if (code === null) return null;
  if (code === 0) return isDay ? { emoji: "☀️", label: "Sunny" } : { emoji: "🌙", label: "Clear" };
  if (code === 1) return isDay ? { emoji: "🌤️", label: "Mostly sunny" } : { emoji: "🌙", label: "Mostly clear" };
  if (code === 2) return isDay ? { emoji: "🌤️", label: "Partly cloudy" } : { emoji: "☁️", label: "Partly cloudy" };
  if (code === 3) return { emoji: "☁️", label: "Cloudy" };
  if (code === 45 || code === 48) return { emoji: "🌫️", label: "Fog" };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return { emoji: "🌧️", label: "Rain" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { emoji: "❄️", label: "Snow" };
  if (code >= 95 && code <= 99) return { emoji: "⛈️", label: "Thunderstorm" };
  return null;
}

/** One column of the sheet's strip: an hour, or a sunrise or sunset between two hours (as Apple's Weather shows them). */
export type ForecastColumn =
  | { kind: "hour"; key: string; label: string; icon: WeatherIcon | null; temperatureC: number; chance: number | null }
  | { kind: "sun"; key: string; label: string; icon: WeatherIcon; text: "Sunrise" | "Sunset" };

/** The sheet's strip from `nowMs`: "Now" first, then each hour, with a chance only from 20%, and the sun's times between them. */
export function forecastColumns(weather: Weather, nowMs: number): ForecastColumn[] {
  // An answer kept from before the sheet has no hours.
  const hours = (weather.hours ?? []).filter((h) => Date.parse(h.time) + HOUR_MS > nowMs);
  const chanceOf = (c: number) => (c >= SHOW_CHANCE_FROM ? c : null);
  const columns: ForecastColumn[] = [];
  hours.forEach((h, i) => {
    const startMs = Date.parse(h.time);
    columns.push(
      i === 0
        ? // Now: the current conditions, with this hour's chance.
          {
            kind: "hour",
            key: h.time,
            label: "Now",
            icon: weatherIcon(weather.code, weather.isDay),
            temperatureC: weather.temperatureC,
            chance: chanceOf(h.chance),
          }
        : {
            kind: "hour",
            key: h.time,
            label: new Date(startMs).toLocaleTimeString("en-GB", { hour: "2-digit" }),
            icon: weatherIcon(h.code, h.isDay),
            temperatureC: h.temperatureC,
            chance: chanceOf(h.chance),
          },
    );
    // A sunrise or sunset within this hour, still to come, right after it.
    for (const e of weather.sun ?? []) {
      const ms = Date.parse(e.time);
      if (ms < startMs || ms >= startMs + HOUR_MS || ms < nowMs) continue;
      columns.push({
        kind: "sun",
        key: e.time,
        label: clock(e.time),
        icon: e.kind === "sunrise" ? { emoji: "🌅", label: "Sunrise" } : { emoji: "🌇", label: "Sunset" },
        text: e.kind === "sunrise" ? "Sunrise" : "Sunset",
      });
    }
  });
  return columns;
}

/** "16:03", in the phone's time zone (as lib/format.ts formatClock). */
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** The chip's second line, "40% rain" or "40% snow", or null when the chance is too small to mention. */
export function chanceText(weather: Pick<Weather, "chance" | "kind">): string | null {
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
