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
/** One forecast hour in milliseconds, including across local clock changes. */
const HOUR_MS = 3600_000;

export interface HourForecast {
  /** The start of the hour, ISO 8601 in UTC. */
  time: string;
  temperatureC: number;
  /** "Feels like": Open-Meteo's apparent temperature, with wind and humidity; null when missing. */
  feelsC: number | null;
  /** WMO weather code, as Open-Meteo gives it; null when missing. */
  code: number | null;
  isDay: boolean;
  /** Chance of precipitation in this hour, 0–100. */
  chance: number;
}

export interface Weather {
  temperatureC: number;
  /** "Feels like" now; null when missing. */
  feelsC: number | null;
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

// v3: answers kept before "feels like" don't have it.
const keyOf = (lat: number, lon: number) => `bike.weather.v3:${roundCoord(lat).toFixed(2)},${roundCoord(lon).toFixed(2)}`;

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
    current: "temperature_2m,apparent_temperature,weather_code,is_day",
    hourly: "temperature_2m,apparent_temperature,weather_code,is_day,precipitation_probability,snowfall",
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
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(v)) return null;
  const ms = Date.parse(`${v}Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(v) ? new Date(ms).toISOString() : null;
};

/** The parts of an Open-Meteo answer the chip and the sheet show, or null if the temperature isn't there. */
export function parseWeather(raw: unknown): Weather | null {
  const data = raw as {
    current?: { time?: unknown; temperature_2m?: unknown; apparent_temperature?: unknown; weather_code?: unknown; is_day?: unknown };
    hourly?: Record<string, unknown>;
    daily?: { sunrise?: unknown; sunset?: unknown };
  };
  const temperature = data?.current?.temperature_2m;
  if (typeof temperature !== "number" || !Number.isFinite(temperature)) return null;
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const probability = (v: unknown) => {
    const n = number(v);
    return n !== null && n >= 0 && n <= 100 ? n : 0;
  };
  const hourly = data.hourly ?? {};
  const times = list(hourly.time).slice(0, SHEET_HOURS);
  const start = utcIso(data.current?.time) ?? times.map(utcIso).find((time) => time !== null);
  const fromHour = start ? Math.floor(Date.parse(start) / HOUR_MS) * HOUR_MS : 0;
  const hours = times.flatMap((t, i): HourForecast[] => {
    const time = utcIso(t);
    const temperatureC = number(list(hourly.temperature_2m)[i]);
    if (!time || temperatureC === null || Date.parse(time) < fromHour || Date.parse(time) >= fromHour + SHEET_HOURS * HOUR_MS) return [];
    const code = number(list(hourly.weather_code)[i]);
    return [
      {
        time,
        temperatureC,
        feelsC: number(list(hourly.apparent_temperature)[i]),
        code,
        isDay: list(hourly.is_day)[i] !== 0,
        chance: probability(list(hourly.precipitation_probability)[i]),
      },
    ];
  });
  // The chip's chance and kind, over the first hours as before.
  const firstHours = (v: unknown) =>
    list(v)
      .slice(0, HOURS_AHEAD)
      .map(number)
      .filter((x): x is number => x !== null);
  const chances = list(hourly.precipitation_probability).slice(0, HOURS_AHEAD).map(probability);
  const snow = firstHours(hourly.snowfall).some((cm) => cm > 0);
  // Only the sunrises and sunsets the sheet can show.
  const fromMs = hours.length > 0 ? Date.parse(hours[0].time) : 0;
  const toMs = hours.length > 0 ? Date.parse(hours[hours.length - 1].time) + HOUR_MS : 0;
  const sun = (["sunrise", "sunset"] as const)
    .flatMap((kind) => list(data.daily?.[kind]).slice(0, 2).map((t) => ({ time: utcIso(t), kind })))
    .filter(
      (e): e is { time: string; kind: "sunrise" | "sunset" } =>
        e.time !== null && Date.parse(e.time) >= fromMs && Date.parse(e.time) < toMs,
    )
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  return {
    temperatureC: temperature,
    feelsC: number(data.current?.apparent_temperature),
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

/** Rain, snow or a thunderstorm by the weather code: an emoji that always comes with its chance. */
export function wetCode(code: number | null): boolean {
  return code !== null && ((code >= 51 && code <= 67) || (code >= 71 && code <= 86) || (code >= 95 && code <= 99));
}

/** One column of the sheet's strip: an hour, or a sunrise or sunset between two hours (as Apple's Weather shows them). */
export type ForecastColumn =
  | {
      kind: "hour";
      key: string;
      label: string;
      icon: WeatherIcon | null;
      temperatureC: number;
      feelsC: number | null;
      chance: number | null;
    }
  | { kind: "sun"; key: string; label: string; icon: WeatherIcon; text: "Sunrise" | "Sunset" };

/**
 * The sheet's strip from `nowMs`: "Now" first, then each hour, and the sun's times between them.
 * An hour's chance shows from 20%, and under a rain, snow or thunder emoji whatever it is (above 0):
 * the weather code and the chance come from different models, and a rain emoji with nothing under
 * it says nothing (owner, 2026-11-28).
 */
export function forecastColumns(weather: Weather, nowMs: number): ForecastColumn[] {
  const endMs = Math.floor(nowMs / HOUR_MS) * HOUR_MS + SHEET_HOURS * HOUR_MS;
  const hours = (weather.hours ?? []).filter((h) => Date.parse(h.time) + HOUR_MS > nowMs && Date.parse(h.time) < endMs);
  if (hours.length === 0) return [];
  const columns: ForecastColumn[] = hours.map((h) => {
    const now = Date.parse(h.time) <= nowMs;
    const code = now ? weather.code : h.code;
    return {
      kind: "hour",
      key: h.time,
      label: now ? "Now" : clock(h.time, false),
      icon: weatherIcon(code, now ? weather.isDay : h.isDay),
      temperatureC: now ? weather.temperatureC : h.temperatureC,
      feelsC: (now ? weather.feelsC : h.feelsC) ?? null,
      chance: h.chance >= SHOW_CHANCE_FROM || (wetCode(code) && h.chance > 0) ? h.chance : null,
    };
  });
  const until = Math.min(endMs, Math.max(...hours.map((h) => Date.parse(h.time))) + HOUR_MS);
  for (const e of weather.sun ?? []) {
    const ms = Date.parse(e.time);
    if (ms < nowMs || ms >= until) continue;
    const text = e.kind === "sunrise" ? "Sunrise" : "Sunset";
    columns.push({
      kind: "sun",
      key: e.time,
      label: clock(e.time),
      icon: { emoji: e.kind === "sunrise" ? "🌅" : "🌇", label: text },
      text,
    });
  }
  // Stable sorting puts a sun event exactly on the hour after that hour's forecast.
  return columns.sort((a, b) => Date.parse(a.key) - Date.parse(b.key));
}

/** Forecast clocks always use Berlin time, regardless of the phone's zone. */
const clock = (iso: string, minutes = true) =>
  new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", ...(minutes ? { minute: "2-digit" } : {}) });

/** "Feels -1°", or null when Open-Meteo didn't say. */
export function feelsText(feelsC: number | null | undefined): string | null {
  return feelsC == null ? null : `Feels ${degrees(feelsC)}`;
}

/** Whole degrees, never "-0°". */
export function degrees(c: number): string {
  return `${Math.round(c) || 0}°`;
}

/** The chip's chance line, "40% rain" or "40% snow", or null when the chance is too small to mention. */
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
