import type { Leg } from "./contract";

export function formatDuration(seconds: number): string {
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function formatDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(1)} km`;
}

// Route blue as in Google Maps / Apple Maps navigation. Trains are drawn in a
// neutral grey on the map, because Berlin line colours (S3 blue, S8 green, ...)
// clash with the route; the line colour stays on the line-name labels and chips.
export const BIKE_COLOR = "#1a73e8";
export const BIKE_CASING_COLOR = "#1558b0";
export const WALK_COLOR = "#1a73e8";
export const MAP_TRANSIT_COLOR = "#5f6368";
export const TRANSIT_FALLBACK_COLOR = "#5f6368";

export function legColor(leg: Leg): string {
  if (leg.mode === "BIKE") return BIKE_COLOR;
  if (leg.mode === "WALK") return WALK_COLOR;
  return leg.color ?? TRANSIT_FALLBACK_COLOR;
}

/** Short label for a leg, e.g. "Bike", "Push", "S7". */
export function legLabel(leg: Leg): string {
  if (leg.mode === "BIKE") return "Bike";
  if (leg.mode === "WALK") return "Push";
  return leg.lineName ?? leg.transitMode ?? "Transit";
}

/** "2026-10-29T08:30" in local time, the format of <input type="datetime-local">. */
export function toLocalInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
