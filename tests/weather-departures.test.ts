import assert from "node:assert/strict";
import { test } from "node:test";
import { toDepartures } from "../lib/departures";
import { apiWeatherUrl, chanceText, getWeather, openMeteoUrl, parseWeather, roundCoord, WEATHER_TTL_MS, type WeatherStore } from "../lib/weather";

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
  assert.deepEqual(w, { temperatureC: 7.4, chance: 55, kind: "rain" });
  assert.equal(parseWeather({ current: { temperature_2m: 1 }, hourly: { precipitation_probability: [80], snowfall: [0.4] } })?.kind, "snow");
  // Freezing without snow in the forecast is still rain: snow only when it is forecast.
  assert.equal(parseWeather({ current: { temperature_2m: -2 }, hourly: { precipitation_probability: [30], snowfall: [0, 0, 0] } })?.kind, "rain");
});

test("weather: the chance shows only from 20%", () => {
  assert.equal(chanceText({ temperatureC: 8, chance: 19, kind: "rain" }), null);
  assert.equal(chanceText({ temperatureC: 8, chance: 20, kind: "rain" }), "20% rain");
  assert.equal(chanceText({ temperatureC: -1, chance: 40, kind: "snow" }), "40% snow");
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
