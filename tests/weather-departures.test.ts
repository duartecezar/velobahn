import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { toDepartures } from "../lib/departures";
import {
  apiWeatherUrl,
  chanceText,
  degrees,
  feelsText,
  forecastColumns,
  getWeather,
  openMeteoUrl,
  parseWeather,
  roundCoord,
  weatherIcon,
  WEATHER_TTL_MS,
  wetCode,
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
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });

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
  // Recorded before "feels like" was asked for: none, and none shown.
  assert.equal(w.feelsC, null);
  assert.deepEqual(w.hours[0], { time: "2026-11-23T13:00:00.000Z", temperatureC: 3.6, feelsC: null, code: 2, isDay: true, chance: 15 });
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
    feelsC: null,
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
  // Under a cloud, 19% stays out and 20% shows.
  const cloudy = w.hours.map((h) => ({ ...h, code: 3 }));
  const withChances: Weather = { ...w, hours: cloudy.map((h, i) => ({ ...h, chance: i === 1 ? 19 : i === 2 ? 20 : 0 })) };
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
  assert.equal(url.searchParams.get("current"), "temperature_2m,apparent_temperature,weather_code,is_day");
  assert.equal(url.searchParams.get("hourly"), "temperature_2m,apparent_temperature,weather_code,is_day,precipitation_probability,snowfall");
  assert.equal(url.searchParams.get("daily"), "sunrise,sunset");
  assert.equal(url.searchParams.get("forecast_hours"), "13");
});

test("weather: Berlin hours across both DST changes, independent of the phone zone", () => {
  const w = parseWeather(recorded)!;
  for (const [times, expected] of [
    [["2026-03-29T00:00:00Z", "2026-03-29T01:00:00Z", "2026-03-29T02:00:00Z"], ["Now", "03", "04"]],
    [["2026-10-25T00:00:00Z", "2026-10-25T01:00:00Z", "2026-10-25T02:00:00Z"], ["Now", "02", "03"]],
  ]) {
    const hours = times.map((time) => ({ ...w.hours[0], time }));
    const columns = forecastColumns({ ...w, hours, sun: [] }, at(times[0]) + 30 * 60_000);
    assert.deepEqual(columns.map((c) => c.label), expected);
  }
});

test("weather: a missing current hour never labels a future forecast Now", () => {
  const w = parseWeather(recorded)!;
  const columns = forecastColumns({ ...w, hours: w.hours.slice(1) }, at("2026-11-23T13:45:00Z"));
  assert.equal(columns[0].label, "15");
  assert.equal(columns[0].kind === "hour" && columns[0].temperatureC, w.hours[1].temperatureC);
});

test("weather: invalid values are omitted and oversized answers stay inside thirteen hours", () => {
  assert.equal(parseWeather({ current: { temperature_2m: NaN } }), null);
  assert.equal(parseWeather({ current: { temperature_2m: Infinity } }), null);
  assert.deepEqual(parseWeather({ current: { temperature_2m: 3 }, hourly: { time: {} }, daily: { sunrise: 1 } })?.hours, []);
  const time = Array.from({ length: 100 }, (_, i) => new Date(at("2026-11-23T13:00:00Z") + i * 3600_000).toISOString().slice(0, -5));
  const w = parseWeather({
    current: { time: "2026-11-23T13:45", temperature_2m: 3 },
    hourly: { time, temperature_2m: time.map(() => 4), precipitation_probability: [150, -1, 20], snowfall: [0, 0, 0, 5] },
    daily: { sunset: ["2026-11-23T13:45", "2026-11-24T01:59", "2026-11-24T02:00"] },
  })!;
  assert.equal(w.hours.length, 13);
  assert.equal(w.chance, 20);
  assert.equal(w.kind, "rain");
  assert.deepEqual(w.hours.slice(0, 3).map((h) => h.chance), [0, 0, 20]);
  const sun = forecastColumns(w, at("2026-11-23T13:45:00Z")).filter((c) => c.kind === "sun");
  assert.deepEqual(sun.map((c) => c.label), ["14:45", "02:59"]);
  assert.ok(JSON.stringify(w).length < 3000);
});

test("weather: v1 browser entries cannot mask the sheet's new answer", async () => {
  const store = memoryStore();
  const nowMs = at("2026-11-23T13:45:00Z");
  store.set("bike.weather:52.50,13.40", JSON.stringify({ atMs: nowMs, weather: { temperatureC: 90 } }));
  const fresh = parseWeather(recorded)!;
  const { calls, fetcher } = countingFetch({ weather: fresh });
  assert.deepEqual(await getWeather(52.5, 13.4, { store, nowMs, fetcher }), fresh);
  assert.equal(calls.length, 1);
});

test("weather: sun events at the first and last hour stay in order and the end boundary is excluded", () => {
  const raw = JSON.parse(JSON.stringify(recorded));
  raw.daily = { sunrise: ["2026-11-23T13:45", "2026-11-24T02:00"], sunset: ["2026-11-24T01:59"] };
  const w = parseWeather(raw)!;
  const columns = forecastColumns(w, at("2026-11-23T13:45:00Z"));
  assert.equal(columns[1].kind, "sun");
  assert.equal(columns.at(-1)?.label, "02:59");
  assert.equal(w.sun.length, 2);
  // A missing temperature does not lose a sun event between the surrounding hours.
  w.hours = w.hours.filter((h) => h.time !== "2026-11-23T15:00:00.000Z");
  w.sun = [{ kind: "sunset", time: "2026-11-23T15:03:00.000Z" }];
  const gap = forecastColumns(w, at("2026-11-23T13:45:00Z"));
  const index = gap.findIndex((c) => c.kind === "sun");
  assert.equal(gap[index - 1].label, "15");
  assert.equal(gap[index + 1].label, "17");
});

// ---- Feels like, and the chance under a rain emoji (owner, 2026-11-28)

const feelsRecorded = JSON.parse(readFileSync(new URL("./data/open-meteo-berlin-mitte-feels.json", import.meta.url), "utf8"));

test("weather: feels like, now and hour by hour, from the same one call (a real answer, 2026-11-28)", () => {
  const w = parseWeather(feelsRecorded)!;
  assert.equal(w.temperatureC, 0.2);
  assert.equal(w.feelsC, -3.9);
  assert.equal(feelsText(w.feelsC), "Feels -4°");
  assert.equal(w.hours[1].feelsC, -3.7);
  const [now, next] = forecastColumns(w, at("2026-11-28T00:30:00Z"));
  assert.equal(now.kind === "hour" && now.feelsC, -3.9);
  assert.equal(next.kind === "hour" && next.feelsC, -3.7);
  // Missing, it says nothing; whole degrees never read "-0°".
  assert.equal(feelsText(null), null);
  assert.equal(feelsText(undefined), null);
  assert.equal(degrees(-0.4), "0°");
  assert.equal(degrees(2.5), "3°");
});

test("weather: a rain emoji always has its chance under it, even below 20% (the recorded 2026-11-23 answer)", () => {
  // Showers (80) and rain (61) at 8 to 18%: the code and the chance come from different models.
  const w = parseWeather(recorded)!;
  const columns = forecastColumns(w, at("2026-11-23T13:45:00Z")).filter((c) => c.kind === "hour");
  const wet = columns.filter((c) => c.kind === "hour" && c.icon?.label === "Rain");
  assert.ok(wet.length >= 5);
  assert.deepEqual(
    wet.map((c) => c.kind === "hour" && c.chance),
    [8, 13, 13, 13, 18],
  );
  assert.equal(wetCode(61), true);
  assert.equal(wetCode(73), true);
  assert.equal(wetCode(95), true);
  assert.equal(wetCode(3), false);
  assert.equal(wetCode(45), false);
  // 0% under a rain code shows nothing; the chip's line keeps its 20% rule.
  const dry: Weather = { ...w, hours: w.hours.map((h) => ({ ...h, chance: 0 })) };
  assert.ok(forecastColumns(dry, at("2026-11-23T13:45:00Z")).every((c) => c.kind !== "hour" || c.chance === null));
  assert.equal(chanceText({ chance: 18, kind: "rain" }), null);
});
