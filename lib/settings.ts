// The rider's settings (docs/decisions.md P5, P6, P7, v0.4, v0.5): the bike and its average speed,
// the types of train to leave out, the bike ticket, and how much elevators matter. Kept in this
// browser under one key; with none stored the app plans as before, at 13.3 km/h with every type of
// train, assumes no bike ticket, and doesn't check elevators.

import { isTime, stableJson } from "./stable-json";

/** Normal bike, or an e-bike (Pedelec) assisted up to 25 km/h. S-Pedelecs and cargo bikes are left out: trains exclude them, or it's unclear (§7). */
export type BikeType = "normal" | "ebike";
/** The types of train a rider can leave out (owner, 2026-11-05). */
export type TrainType = "sbahn" | "ubahn" | "regional" | "tram";
/** "My bike ticket" (P7): its zones, or none. The Deutschlandticket doesn't include a bike. */
export type BikeTicket = "none" | "AB" | "ABC";
/** Elevators (P6): routes through a station without one dropped, moved down, or not checked. */
export type ElevatorMode = "required" | "preferred" | "any";

export interface Settings {
  bike: BikeType;
  /** Average riding speed, stops included, in km/h. */
  speedKmh: number;
  /** Train types left out of every search; never all of them (Bike only does that). */
  avoid: TrainType[];
  ticket: BikeTicket;
  /**
   * When the bike ticket is valid, as Berlin calendar dates ("2026-12-16"), both or neither, and only
   * with a ticket (owner, 2026-12-03): the monthly one doesn't renew by itself. Without them, as before.
   */
  ticketFrom?: string;
  ticketTo?: string;
  elevators: ElevatorMode;
  /** Chosen by hand: then another bike keeps it; otherwise it follows the bike (an e-bike needs elevators). */
  elevatorsByHand?: true;
  /** Spoken get-off alerts on trains (v0.5.3): on unless switched off, so settings stored before have them. */
  spokenAlerts?: false;
  /** "Send anonymous usage counts" (v0.8.0, lib/usage-counts.ts): off unless switched on. */
  usageCounts?: true;
  /** The day of the last backup saved (lib/backup.ts), as a Berlin calendar date. */
  lastBackupAt?: string;
  /** The day the History sheet's backup reminder was closed: hidden for 30 days from then. */
  backupReminderClosedAt?: string;
  /** When the rider last changed a setting here, for sync (v0.6); absent on settings stored before. */
  settingsUpdatedAt?: number;
}

export const SETTINGS_KEY = "bike-project:settings:v1";

/** 13.3 km/h: Berlin's average by bike, stops included; Pedelecs ride about 2 km/h faster, 17 to be safe (P5). */
export const DEFAULT_SPEED_KMH: Record<BikeType, number> = { normal: 13.3, ebike: 17 };
export const MIN_SPEED_KMH = 8;
export const MAX_SPEED_KMH = 25;
export const SPEED_STEP_KMH = 0.5;

export const BIKE_TYPES: { id: BikeType; label: string }[] = [
  { id: "normal", label: "Normal bike" },
  { id: "ebike", label: "E-bike (Pedelec, up to 25 km/h)" },
];

/** Each train type and the MOTIS modes it stands for. */
export const TRAIN_TYPES: { id: TrainType; label: string; modes: string[] }[] = [
  { id: "sbahn", label: "S-Bahn", modes: ["SUBURBAN"] },
  { id: "ubahn", label: "U-Bahn", modes: ["SUBWAY"] },
  { id: "regional", label: "Regional (RE/RB)", modes: ["REGIONAL_RAIL", "REGIONAL_FAST_RAIL"] },
  { id: "tram", label: "Tram", modes: ["TRAM"] },
];

/** A heavy e-bike can't reasonably be carried up stairs (P6). */
export const DEFAULT_ELEVATORS: Record<BikeType, ElevatorMode> = { normal: "any", ebike: "required" };

export const ELEVATOR_MODES: { id: ElevatorMode; label: string }[] = [
  { id: "required", label: "Required" },
  { id: "preferred", label: "Preferred" },
  { id: "any", label: "Doesn't matter" },
];

export const BIKE_TICKETS: { id: BikeTicket; label: string }[] = [
  { id: "AB", label: "AB" },
  { id: "ABC", label: "ABC" },
  { id: "none", label: "None" },
];

export const DEFAULT_SETTINGS: Settings = {
  bike: "normal",
  speedKmh: DEFAULT_SPEED_KMH.normal,
  avoid: [],
  ticket: "none",
  elevators: DEFAULT_ELEVATORS.normal,
};

const isTrainType = (v: unknown): v is TrainType => TRAIN_TYPES.some((t) => t.id === v);
const isElevatorMode = (v: unknown): v is ElevatorMode => ELEVATOR_MODES.some((m) => m.id === v);

/** A real calendar date written as "2026-12-16". */
export function isCalendarDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** A speed the app plans with: within 8–25 km/h, to a tenth. */
export function validSpeed(kmh: unknown): kmh is number {
  return typeof kmh === "number" && Number.isFinite(kmh) && kmh >= MIN_SPEED_KMH && kmh <= MAX_SPEED_KMH;
}

/** Stored settings as far as they make sense; anything missing or damaged is the default. */
export function parseSettings(v: unknown): Settings {
  const s = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof Settings, unknown>>;
  const bike: BikeType = s.bike === "ebike" ? "ebike" : "normal";
  const avoid = Array.isArray(s.avoid) ? [...new Set(s.avoid.filter(isTrainType))] : [];
  const byHand = s.elevatorsByHand === true;
  const ticket: BikeTicket = s.ticket === "AB" || s.ticket === "ABC" ? s.ticket : "none";
  const datesKept = ticket !== "none" && isCalendarDate(s.ticketFrom) && isCalendarDate(s.ticketTo) && s.ticketFrom <= s.ticketTo;
  return {
    bike,
    speedKmh: validSpeed(s.speedKmh) ? Math.round(s.speedKmh * 10) / 10 : DEFAULT_SPEED_KMH[bike],
    // All of them left out would leave no train: then none is.
    avoid: avoid.length < TRAIN_TYPES.length ? avoid : [],
    ticket,
    ...(datesKept ? { ticketFrom: s.ticketFrom as string, ticketTo: s.ticketTo as string } : {}),
    // Settings stored before v0.5 have none: the bike's own.
    ...(byHand && isElevatorMode(s.elevators)
      ? { elevators: s.elevators, elevatorsByHand: true as const }
      : { elevators: DEFAULT_ELEVATORS[bike] }),
    ...(s.spokenAlerts === false ? { spokenAlerts: false as const } : {}),
    ...(s.usageCounts === true ? { usageCounts: true as const } : {}),
    ...(isCalendarDate(s.lastBackupAt) ? { lastBackupAt: s.lastBackupAt } : {}),
    ...(isCalendarDate(s.backupReminderClosedAt) ? { backupReminderClosedAt: s.backupReminderClosedAt } : {}),
    ...(isTime(s.settingsUpdatedAt) ? { settingsUpdatedAt: s.settingsUpdatedAt } : {}),
  };
}

/** The settings without what is this phone's alone (the backup's dates) or sync's own time: what syncs. */
export function syncedSettings({ settingsUpdatedAt: _, lastBackupAt: _b, backupReminderClosedAt: _c, ...rest }: Settings): Omit<Settings, "settingsUpdatedAt" | "lastBackupAt" | "backupReminderClosedAt"> {
  return rest;
}

/** The rider's change, stamped for sync (v0.6) when something that syncs changed; otherwise the time it had. */
export function stampSettings(before: Settings, next: Settings, nowMs: number): Settings {
  if (stableJson(syncedSettings(before)) !== stableJson(syncedSettings(next))) return { ...next, settingsUpdatedAt: nowMs };
  const { settingsUpdatedAt: _, ...rest } = next;
  return before.settingsUpdatedAt ? { ...rest, settingsUpdatedAt: before.settingsUpdatedAt } : rest;
}

/** Whether the trip says when to get off. */
export const spokenAlertsOn = (settings: Settings) => settings.spokenAlerts !== false;

/** Spoken alerts switched on or off; on is stored as nothing, as before v0.5.3. */
export function withSpokenAlerts(settings: Settings, on: boolean): Settings {
  const { spokenAlerts: _, ...rest } = settings;
  return on ? rest : { ...rest, spokenAlerts: false };
}

/** Whether the phone sends its anonymous usage counts at Start: only once switched on. */
export const usageCountsOn = (settings: Settings) => settings.usageCounts === true;

/** The usage counts switched on or off; off is stored as nothing, as settings before v0.8.0 have. */
export function withUsageCounts(settings: Settings, on: boolean): Settings {
  const { usageCounts: _, ...rest } = settings;
  return on ? { ...rest, usageCounts: true } : rest;
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? parseSettings(JSON.parse(raw)) : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** False when the browser blocks storage: the settings then hold until the page closes. */
export function storeSettings(settings: Settings): boolean {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** Another bike: its own default speed, and its own elevator mode unless one was chosen by hand. */
export function withBike(settings: Settings, bike: BikeType): Settings {
  return { ...settings, bike, speedKmh: DEFAULT_SPEED_KMH[bike], ...(settings.elevatorsByHand ? {} : { elevators: DEFAULT_ELEVATORS[bike] }) };
}

/** An elevator mode chosen by hand: kept from then on, whatever the bike. */
export function withElevatorMode(settings: Settings, elevators: ElevatorMode): Settings {
  return { ...settings, elevators, elevatorsByHand: true };
}

/** Half a km/h up or down, onto the half-km/h steps (13.3 goes to 13.5 or 13), within 8–25. */
export function stepSpeed(kmh: number, direction: 1 | -1): number {
  const steps = kmh / SPEED_STEP_KMH;
  const next = (direction === 1 ? Math.floor(steps + 1e-9) + 1 : Math.ceil(steps - 1e-9) - 1) * SPEED_STEP_KMH;
  return Math.min(MAX_SPEED_KMH, Math.max(MIN_SPEED_KMH, next));
}

/**
 * The settings with a train type left out or back in; null when that would leave out the last
 * type (Bike only is the way to ride without trains).
 */
export function withAvoided(settings: Settings, type: TrainType, avoided: boolean): Settings | null {
  const avoid = avoided ? [...new Set([...settings.avoid, type])] : settings.avoid.filter((t) => t !== type);
  if (avoid.length >= TRAIN_TYPES.length) return null;
  return { ...settings, avoid: TRAIN_TYPES.map((t) => t.id).filter((id) => avoid.includes(id)) };
}

/** Metres a second, for the planner and the trip's pace. */
export function speedMps(kmh: number): number {
  return kmh / 3.6;
}

/** "13.3 km/h", "17 km/h". */
export function speedText(kmh: number): string {
  return `${Number.isInteger(kmh) ? kmh : kmh.toFixed(1)} km/h`;
}

/** The MOTIS modes of the train types left out. */
export function avoidedModes(avoid: readonly TrainType[]): Set<string> {
  return new Set(TRAIN_TYPES.filter((t) => avoid.includes(t.id)).flatMap((t) => t.modes));
}

/** Whether a train of this mode is of a type left out. */
export function isAvoided(avoid: readonly TrainType[], transitMode: string | undefined): boolean {
  return transitMode !== undefined && avoidedModes(avoid).has(transitMode);
}
