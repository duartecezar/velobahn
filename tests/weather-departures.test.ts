import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { toDepartures } from "../lib/departures";
import {
  apiWeatherUrl,
  chanceText,
  forecastColumns,
  getWeather,
  openMeteoUrl,
  parseWeather,
  roundCoord,
  weatherIcon,
  WEATHER_TTL_MS,
  type Weather,
  type WeatherStore,
} from "../lib/weather";

// ---- Departures

const stopTime = (min: number, extra: Record<string, unknown> = {}, place: Record<string, unknown> = {}) => ({
  routeShortName: "S1",
  headsign: "Somewhere",
  realTime: true,
  place: {
    departure: `2026-01-01T12:${String(min).padStart(2, "0")}:00Z`,
    scheduledDeparture: `2026-01-01T12:${String(min).padStart(2, "0")}:00Z`,
    track: "2",
    ...place,
  },
  ...extra,
});

test("departures: only the asked line, in time order", () => {
  const raw = { stopTimes: [stopTime(20), stopTime(5, { routeShortName: "S2" }), stopTime(10)] };
  const list = toDepartures(raw, "S1");
  assert.deepEqual(
    list.map((d) => d.scheduledTime.slice(14, 16)),
    ["10", "20"],
  );
  assert.equal(list[0].track, "2");
});

test("departures: only the asked direction, when the answer says which", () => {
  const raw = { stopTimes: [stopTime(1, { directionId: "0" }), stopTime(2, { directionId: "1" }), stopTime(3)] };
  assert.deepEqual(
    toDepartures(raw, "S1", "0").map((d) => d.scheduledTime.slice(14, 16)),
    ["01", "03"],
  );
});

test("departures: a cancelled trip, a cancelled stop and a normal one", () => {
  const raw = {
    stopTimes: [
      stopTime(1, { tripCancelled: true }),
      stopTime(2, {}, { cancelled: true }),
      stopTime(3, { cancelled: true }),
      stopTime(4),
    ],
  };
  assert.deepEqual(
    toDepartures(raw, "S1").map((d) => d.cancelled),
    [true, true, true, false],
  );
});

test("departures: a train that doesn't take passengers here is left out, unless cancelled", () => {
  const raw = { stopTimes: [stopTime(1, { pickupDropoffType: "NOT_ALLOWED" }), stopTime(2, { pickupDropoffType: "NOT_ALLOWED", tripCancelled: true })] };
  const list = toDepartures(raw);
  assert.equal(list.length, 1);
  assert.equal(list[0].cancelled, true);
});

test("departures: bikes not allowed is kept, and a broken answer gives none", () => {
  const vbb = { source: "de_VBB.gtfs.zip/stop_times.txt:1" };
  assert.equal(toDepartures({ stopTimes: [stopTime(1, { bikesAllowed: false, ...vbb })] })[0].bikesAllowed, false);
  assert.deepEqual(toDepartures(null), []);
  assert.deepEqual(toDepartures({ stopTimes: [{ routeShortName: "S1" }] }), []);
});

// ---- Weather

test("weather: the phone asks our server, with the position rounded to two decimals", () => {
  assert.equal(roundCoord(52.516789), 52.52);
  assert.equal(roundCoord(13.404321), 13.4);
  const url = new URL(apiWeatherUrl(52.516789, 13.404321), "http://localhost");
  assert.equal(url.pathname, "/api/weather");
  assert.equal(url.searchParams.get("lat"), "52.52");
  assert.equal(url.searchParams.get("lon"), "13.40");
  assert.ok(!url.toString().includes("516789"));
  assert.ok(!url.toString().includes("open-meteo"));
});

test("weather: the server rounds again before calling Open-Meteo", () => {
  // A client that didn't round still can't send an exact position on.
  const url = new URL(openMeteoUrl(52.516789, 13.404321));
  assert.equal(url.host, "api.open-meteo.com");
  assert.equal(url.searchParams.get("latitude"), "52.52");
  assert.equal(url.searchParams.get("longitude"), "13.40");
});

test("weather: rain or snow chance is the highest of the next hours", () => {
  const w = parseWeather({ current: { temperature_2m: 7.4 }, hourly: { precipitation_probability: [10, 55, 30], snowfall: [0, 0, 0] } });
  assert.deepEqual({ temperatureC: w?.temperatureC, chance: w?.chance, kind: w?.kind }, { temperatureC: 7.4, chance: 55, kind: "rain" });
  assert.equal(parseWeather({ current: { temperature_2m: 1 }, hourly: { precipitation_probability: [80], snowfall: [0.4] } })?.kind, "snow");
  // Freezing without snow in the forecast is still rain: snow only when it is forecast.
  assert.equal(parseWeather({ current: { temperature_2m: -2 }, hourly: { precipitation_probability: [30], snowfall: [0, 0, 0] } })?.kind, "rain");
});

test("weather: the chance shows only from 20%", () => {
  assert.equal(chanceText({ chance: 19, kind: "rain" }), null);
  assert.equal(chanceText({ chance: 20, kind: "rain" }), "20% rain");
  assert.equal(chanceText({ chance: 40, kind: "snow" }), "40% snow");
  assert.equal(parseWeather({}), null);
});

function memoryStore(): WeatherStore {
  const map = new Map<string, string>();
  return { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
}

// What our /api/weather answers.
const answer = { weather: { temperatureC: 12, chance: 40, kind: "rain" } };

function countingFetch(body: unknown = answer, ok = true) {
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    calls.push(String(url));
    return new Response(JSON.stringify(body), { status: ok ? 200 : 500 });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
}

test("weather: one call per 1 km square every 30 minutes", async () => {
  const store = memoryStore();
  const { calls, fetcher } = countingFetch();
  const t0 = Date.parse("2026-01-01T12:00:00Z");
  assert.equal((await getWeather(52.5161, 13.4049, { store, nowMs: t0, fetcher }))?.chance, 40);
  // A few hundred metres away, in the same rounded square: no new call.
  await getWeather(52.5189, 13.4011, { store, nowMs: t0 + 60_000, fetcher });
  await getWeather(52.5161, 13.4049, { store, nowMs: t0 + WEATHER_TTL_MS - 1, fetcher });
  assert.equal(calls.length, 1);
  // Later, or elsewhere: a new call.
  await getWeather(52.5161, 13.4049, { store, nowMs: t0 + WEATHER_TTL_MS, fetcher });
  await getWeather(52.4, 13.3, { store, nowMs: t0, fetcher });
  assert.equal(calls.length, 3);
  assert.ok(calls.every((url) => url.startsWith("/api/weather?")));
});

test("weather: a failure shows nothing and isn't kept", async () => {
  const store = memoryStore();
  const failing = countingFetch({}, false);
  assert.equal(await getWeather(52.5, 13.4, { store, fetcher: failing.fetcher }), null);
  const broken = countingFetch({ weather: null });
  assert.equal(await getWeather(52.5, 13.4, { store, fetcher: broken.fetcher }), null);
  const offline = (async () => {
    throw new TypeError("offline");
  }) as unknown as typeof fetch;
  assert.equal(await getWeather(52.5, 13.4, { store, fetcher: offline }), null);
  const good = countingFetch();
  await getWeather(52.5, 13.4, { store, fetcher: good.fetcher });
  assert.equal(good.calls.length, 1);
});

// ---- The emoji and the next hours (a recorded Open-Meteo answer for the 1 km square in central
// Berlin, 52.52, 13.41, on 2026-11-23 at 13:45 UTC, trimmed to what the app reads)

const recorded = JSON.parse(readFileSync(new URL("./data/open-meteo-berlin-mitte.json", import.meta.url), "utf8")) as unknown;
const at = (iso: string) => Date.parse(iso);
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

test("weather: the emoji for each WMO code, by day and by night, with a word for screen readers", () => {
  assert.deepEqual(weatherIcon(0, true), { emoji: "☀️", label: "Sunny" });
  assert.deepEqual(weatherIcon(0, false), { emoji: "🌙", label: "Clear" });
  assert.equal(weatherIcon(1, true)?.emoji, "🌤️");
  assert.equal(weatherIcon(1, false)?.emoji, "🌙");
  assert.equal(weatherIcon(2, true)?.emoji, "🌤️");
  assert.equal(weatherIcon(2, false)?.emoji, "☁️");
  assert.deepEqual(weatherIcon(3, false), { emoji: "☁️", label: "Cloudy" });
  for (const code of [45, 48]) assert.equal(weatherIcon(code, true)?.emoji, "🌫️");
  for (const code of [51, 55, 61, 67, 80, 82]) assert.deepEqual(weatherIcon(code, true), { emoji: "🌧️", label: "Rain" });
  for (const code of [71, 77, 85, 86]) assert.deepEqual(weatherIcon(code, false), { emoji: "❄️", label: "Snow" });
  for (const code of [95, 96, 99]) assert.equal(weatherIcon(code, true)?.label, "Thunderstorm");
  // A code it doesn't know, or none: no emoji.
  assert.equal(weatherIcon(68, true), null);
  assert.equal(weatherIcon(null, true), null);
});

test("weather: the recorded answer, read: now, 13 hours from the current one, and only the sunset within them", () => {
  const w = parseWeather(recorded)!;
  assert.equal(w.temperatureC, 3.5);
  assert.equal(w.code, 3);
  assert.equal(w.isDay, true);
  // The chip as before: the highest of the first three hours (15, 40, 8), rain.
  assert.equal(w.chance, 40);
  assert.equal(w.kind, "rain");
  assert.equal(w.hours.length, 13);
  assert.deepEqual(w.hours[0], { time: "2026-11-23T13:00:00.000Z", temperatureC: 3.6, code: 2, isDay: true, chance: 15 });
  assert.equal(w.hours[3].isDay, false);
  // Today's sunset at 15:03 UTC; tomorrow's sunrise is after the last hour.
  assert.deepEqual(w.sun, [{ time: "2026-11-23T15:03:00.000Z", kind: "sunset" }]);
});

test("weather: the sheet's strip, Now first, the sunset right after its hour, chances only from 20%", () => {
  const w = parseWeather(recorded)!;
  const columns = forecastColumns(w, at("2026-11-23T13:45:00Z"));
  // Now, 12 more hours, and the sunset.
  assert.equal(columns.length, 14);
  const [now, next] = columns;
  assert.deepEqual(now, {
    kind: "hour",
    key: "2026-11-23T13:00:00.000Z",
    label: "Now",
    icon: weatherIcon(3, true),
    temperatureC: 3.5,
    chance: null,
  });
  assert.equal(next.kind === "hour" && next.chance, 40);
  const sunset = columns.findIndex((c) => c.kind === "sun");
  assert.equal(columns[sunset - 1].key, "2026-11-23T15:00:00.000Z");
  assert.deepEqual(columns[sunset], {
    kind: "sun",
    key: "2026-11-23T15:03:00.000Z",
    label: clock("2026-11-23T15:03:00Z"),
    icon: { emoji: "🌇", label: "Sunset" },
    text: "Sunset",
  });
  // 19% stays out, 20% shows.
  const withChances: Weather = { ...w, hours: w.hours.map((h, i) => ({ ...h, chance: i === 1 ? 19 : i === 2 ? 20 : 0 })) };
  const [, h1, h2] = forecastColumns(withChances, at("2026-11-23T13:45:00Z"));
  assert.equal(h1.kind === "hour" && h1.chance, null);
  assert.equal(h2.kind === "hour" && h2.chance, 20);
});

test("weather: a sunset already gone is left out; a sunrise in the window goes after its hour", () => {
  const w = parseWeather(recorded)!;
  const later = forecastColumns(w, at("2026-11-23T15:30:00Z"));
  assert.equal(later[0].key, "2026-11-23T15:00:00.000Z");
  assert.equal(later[0].label, "Now");
  assert.ok(later.every((c) => c.kind === "hour"));
  const dawn: Weather = { ...w, sun: [{ time: "2026-11-23T20:40:00.000Z", kind: "sunrise" }] };
  const columns = forecastColumns(dawn, at("2026-11-23T13:45:00Z"));
  const i = columns.findIndex((c) => c.kind === "sun");
  assert.equal(columns[i - 1].key, "2026-11-23T20:00:00.000Z");
  assert.equal(columns[i].kind === "sun" && columns[i].text, "Sunrise");
  assert.equal(columns[i].icon?.emoji, "🌅");
});

test("weather: Open-Meteo is asked for the sheet's fields in the same one call", () => {
  const url = new URL(openMeteoUrl(52.52, 13.41));
  assert.equal(url.searchParams.get("current"), "temperature_2m,weather_code,is_day");
  assert.equal(url.searchParams.get("hourly"), "temperature_2m,weather_code,is_day,precipitation_probability,snowfall");
  assert.equal(url.searchParams.get("daily"), "sunrise,sunset");
  assert.equal(url.searchParams.get("forecast_hours"), "13");
});
