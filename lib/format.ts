import type { Leg } from "./contract";
import { lineStyle } from "./line-colors";

export function formatDuration(seconds: number): string {
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
}

export function formatDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(1)} km`;
}

// Route colour: an indigo blue, so bike legs don't look like the S3, U7 or U8 lines.
// Transit legs use the line's own colour, exactly as Google Maps shows it (lib/line-colors.ts).
export const BIKE_COLOR = "#4357f0";
export const BIKE_CASING_COLOR = "#2a36b8";
export const WALK_COLOR = "#4357f0";
/** Other route options on the map, behind the selected one. */
export const ALT_ROUTE_COLOR = "#a8c7fa";

export function legColor(leg: Leg): string {
  if (leg.mode === "BIKE") return BIKE_COLOR;
  if (leg.mode === "WALK") return WALK_COLOR;
  return lineStyle(leg).bg;
}

/** "S+U Zoologischer Garten Bhf (Berlin)" → "S+U Zoologischer Garten": shorter, as Google Maps shows stations. */
export function shortStationName(name: string): string {
  return name
    .replace(/\s*\(Berlin\)\s*$/, "")
    .replace(/\s+Bhf\.?(?=\s|\/|$)/g, "")
    .trim();
}

/** Short label for a leg, e.g. "Bike", "Push", "S7". */
export function legLabel(leg: Leg): string {
  if (leg.mode === "BIKE") return "Bike";
  if (leg.mode === "WALK") return "Push";
  return leg.lineName ?? leg.transitMode ?? "Transit";
}

const berlinInput = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** Berlin wall time for the planner's datetime-local input. */
export function toLocalInputValue(date: Date): string {
  return berlinInput.format(date).replace(" ", "T");
}

/** Round-trip the two Berlin offsets. Prefer the first occurrence of a repeated autumn hour. */
export function fromBerlinInput(value: string): Date {
  for (const offset of ["+02:00", "+01:00"]) {
    const date = new Date(value + offset);
    if (Number.isFinite(date.getTime()) && toLocalInputValue(date) === value) return date;
  }
  return new Date(NaN);
}
