"use client";

import { useEffect, useRef, useState } from "react";
import type { LonLat } from "@/lib/geo";
import {
  cachedWeather,
  chanceText,
  degrees,
  feelsText,
  forecastColumns,
  getWeather,
  roundCoord,
  weatherIcon,
  type ForecastColumn,
  type Weather,
  type WeatherStore,
} from "@/lib/weather";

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

/**
 * The phone's emoji for the weather now, the temperature, what it feels like, and a real chance
 * of rain or snow in the next hours, in a corner of the map. Hidden when unknown. In the planner a tap opens the
 * next hours; during a trip it stays a plain chip, out of the way.
 */
export function WeatherChip({ at, trip }: { at: LonLat | null; trip: boolean }) {
  const [weather, setWeather] = useState<Weather | null>(null);
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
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

  useEffect(() => {
    if (!open) return;
    // Advance the strip while it is open without making another weather request.
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [open]);

  useEffect(() => setOpen(false), [trip, square]);

  if (!weather || !at) return null;
  const temperature = degrees(weather.temperatureC);
  const feels = feelsText(weather.feelsC);
  const chance = chanceText(weather);
  const icon = weatherIcon(weather.code, weather.isDay);
  const label = [
    `Weather: ${icon ? `${icon.label}, ` : ""}${temperature.replace("°", " degrees")}`,
    feels && `feels like ${degrees(weather.feelsC!).replace("°", " degrees")}`,
    chance && `${weather.chance}% chance of ${weather.kind} in the next hours`,
  ]
    .filter(Boolean)
    .join(", ");
  const face = (
    <>
      {/* The emoji and the temperature centred on one line, whatever the emoji font's own height. */}
      <b className="weather-now">
        {icon && (
          <span className="weather-emoji" aria-hidden="true">
            {icon.emoji}
          </span>
        )}
        <span>{temperature}</span>
      </b>
      {feels && <span className="weather-feels">{feels}</span>}
      {chance && <span className="weather-chance">{chance}</span>}
    </>
  );
  if (trip) {
    return (
      <div className="weather on-trip" role="img" aria-label={label}>
        {face}
      </div>
    );
  }
  const columns = forecastColumns(weather, now);
  return (
    <>
      <button
        type="button"
        className="weather"
        aria-label={`${label}. Show the next hours`}
        aria-expanded={open}
        disabled={columns.length === 0}
        aria-haspopup="dialog"
        onClick={() => {
          setNow(Date.now());
          setOpen(true);
        }}
      >
        {face}
      </button>
      {open && columns.length > 0 && <WeatherSheet columns={columns} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The next hours in one row, as the Conditions strip of Apple's Weather: the sunrise or sunset in its place. */
function WeatherSheet({ columns, onClose }: { columns: ForecastColumn[]; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={dialogRef}
      className="weather-sheet"
      aria-label="The next hours"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) onClose();
      }}
    >
      <header>
        <h2>Next hours</h2>
        <button type="button" className="station-sheet-close" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </header>
      <ol className="weather-hours" tabIndex={0} aria-label="Hourly forecast">
        {columns.map((c) => (
          <li key={`${c.kind}:${c.key}`} className={c.kind === "sun" ? "sun" : undefined}>
            <span className="weather-hour">{c.label}</span>
            <span className="weather-hour-emoji" role="img" aria-label={c.icon?.label ?? "Unknown"}>
              {c.icon?.emoji ?? "·"}
            </span>
            {/* Always there, empty when not shown, so the temperatures stay in one line. */}
            <span className="weather-hour-chance">{c.kind === "hour" && c.chance !== null ? `${c.chance}%` : ""}</span>
            <span className="weather-hour-value">{c.kind === "hour" ? degrees(c.temperatureC) : c.text}</span>
            <span className="weather-hour-feels" aria-label={c.kind === "hour" && c.feelsC !== null ? `feels like ${degrees(c.feelsC)}` : undefined}>
              {c.kind === "hour" && c.feelsC !== null ? `feels ${degrees(c.feelsC)}` : ""}
            </span>
          </li>
        ))}
      </ol>
      <p className="weather-credit">
        Weather by{" "}
        <a href="https://open-meteo.com/" target="_blank" rel="noopener">
          Open-Meteo
        </a>
      </p>
    </dialog>
  );
}
