"use client";

import { useEffect, useRef, useState } from "react";
import type { LonLat } from "@/lib/geo";
import { cachedWeather, chanceText, getWeather, roundCoord, type Weather, type WeatherStore } from "@/lib/weather";

/** How often to look again; the answer itself is kept for 30 minutes (lib/weather.ts). */
const CHECK_MS = 5 * 60_000;
/**
 * A new place waits this long before asking our server: at start the chip has central
 * Berlin until the user's own position arrives a moment later, and only that one is asked for.
 */
const SETTLE_MS = 1500;

// Memory first; the browser's storage keeps answers across the reload a trip may start with.
const memory = new Map<string, string>();
const store: WeatherStore = {
  get(key) {
    try {
      return memory.get(key) ?? localStorage.getItem(key);
    } catch {
      return memory.get(key) ?? null;
    }
  },
  set(key, value) {
    memory.set(key, value);
    try {
      localStorage.setItem(key, value);
    } catch {
      // Private mode or blocked storage: memory only.
    }
  },
};

/** Temperature, and a real chance of rain or snow in the next hours, in a corner of the map. Hidden when unknown. */
export function WeatherChip({ at, trip }: { at: LonLat | null; trip: boolean }) {
  const [weather, setWeather] = useState<Weather | null>(null);
  const [tick, setTick] = useState(0);
  // Only the rounded square matters: moving inside it changes nothing.
  const square = at ? `${roundCoord(at[1])},${roundCoord(at[0])}` : null;
  const latest = useRef(at);
  latest.current = at;

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), CHECK_MS);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const point = latest.current;
    if (!point) return;
    let stale = false;
    const ask = () =>
      void getWeather(point[1], point[0], { store }).then((w) => {
        if (!stale) setWeather(w);
      });
    const known = cachedWeather(store, point[1], point[0], Date.now());
    if (known) setWeather(known);
    const id = known ? null : setTimeout(ask, SETTLE_MS);
    return () => {
      stale = true;
      if (id !== null) clearTimeout(id);
    };
  }, [square, tick]);

  if (!weather || !at) return null;
  const temperature = Math.round(weather.temperatureC);
  const chance = chanceText(weather);
  return (
    <div
      className={trip ? "weather on-trip" : "weather"}
      role="img"
      aria-label={`Weather: ${temperature} degrees${chance ? `, ${weather.chance}% chance of ${weather.kind} in the next hours` : ""}`}
    >
      <b>{temperature}°</b>
      {chance && <span>{chance}</span>}
    </div>
  );
}
