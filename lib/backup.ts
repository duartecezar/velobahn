// A backup of what this phone keeps (owner, 2026-12-17). The trips, saved places and settings live
// only in this browser's storage, which goes when the home-screen icon is deleted or the browser's
// data is cleared. The backup is a file with the move code's content and format version
// (lib/move-data.ts), as JSON: saved through the share sheet or a download, read back as a paste
// from the old address is, adding and never replacing. It never goes over the network.

import { addDays, berlinDate, daysBetween, dayText } from "./bike-ticket";
import { PREF_DEFAULTS } from "./device-prefs";
import { applyMove, collect, countPlaces, describeAdded, fromPayload, planMove, toPayload, type Moved } from "./move-data";
import { DEFAULT_SETTINGS, type Settings } from "./settings";

/** The History sheet's reminder: from this many trips. */
export const REMINDER_MIN_TRIPS = 5;
/** A backup older than this, in days, is due again. */
export const BACKUP_DUE_DAYS = 30;
/** Closed, the reminder stays away this many days. */
export const REMINDER_HIDDEN_DAYS = 30;
/** Larger than any backup the app makes: a file picked by mistake isn't read whole. */
export const MAX_BACKUP_BYTES = 50_000_000;

export interface BackupFile {
  name: string;
  text: string;
  type: "application/json";
  trips: number;
  places: number;
}

type Get = Pick<Storage, "getItem">;

/**
 * This phone's data as a backup file named by the Berlin date. Its settings say the day it was
 * made, so a phone restored from it knows there is a backup.
 */
export function backupFile(storage: Get, nowMs: number): BackupFile {
  const today = berlinDate(nowMs);
  const moved = collect(storage);
  moved.settings = { ...(moved.settings ?? DEFAULT_SETTINGS), lastBackupAt: today };
  return {
    name: `velobahn-backup-${today}.json`,
    text: JSON.stringify(toPayload(moved)),
    type: "application/json",
    trips: moved.history?.length ?? 0,
    places: moved.places ? countPlaces(moved.places) : 0,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "Saved: 34 trips, 5 places." */
export const savedText = (file: Pick<BackupFile, "trips" | "places">) => `Saved: ${plural(file.trips, "trip", "trips")}, ${plural(file.places, "place", "places")}.`;

/** "Last backup: Thu 17 Dec", or "No backup yet". */
export const lastBackupText = (settings: Settings) => (settings.lastBackupAt ? `Last backup: ${dayText(settings.lastBackupAt)}` : "No backup yet");

/** A backup saved today: its date kept, and the reminder's closed date no longer needed. */
export function withBackupSaved(settings: Settings, nowMs: number): Settings {
  const { backupReminderClosedAt: _, ...rest } = settings;
  return { ...rest, lastBackupAt: berlinDate(nowMs) };
}

/** The reminder closed today. */
export const withReminderClosed = (settings: Settings, nowMs: number): Settings => ({ ...settings, backupReminderClosedAt: berlinDate(nowMs) });

/** Whether the History sheet reminds: 5 trips or more, no backup in 30 days, not closed in the last 30. */
export function backupReminderDue(settings: Settings, trips: number, nowMs: number): boolean {
  if (trips < REMINDER_MIN_TRIPS) return false;
  const today = berlinDate(nowMs);
  if (settings.lastBackupAt && daysBetween(settings.lastBackupAt, today) <= BACKUP_DUE_DAYS) return false;
  if (settings.backupReminderClosedAt && today < addDays(settings.backupReminderClosedAt, REMINDER_HIDDEN_DAYS)) return false;
  return true;
}

/** Why a file can't be restored: not a backup, from a newer Velobahn, holding nothing, or the browser wouldn't keep it. */
export type BackupError = "not-a-backup" | "newer" | "nothing" | "failed";

/**
 * A backup of a phone with nothing on it: no trips, no places, the default settings (whatever its
 * backup dates) and the small choices at their defaults, as the map stores them on its first load.
 */
function holdsNothing(moved: Moved): boolean {
  if (moved.history || moved.places) return false;
  if (moved.settings) {
    const { lastBackupAt: _, backupReminderClosedAt: __, ...settings } = moved.settings;
    if (JSON.stringify(settings) !== JSON.stringify(DEFAULT_SETTINGS)) return false;
  }
  return Object.entries(moved.prefs).every(([key, value]) => PREF_DEFAULTS[key] === value);
}

/**
 * A backup file added to this phone as a paste from the old address is (lib/move-data.ts):
 * checked the same way, merged by id, nothing here replaced. `added` says what came in, empty
 * when everything was here already; a backup holding nothing is said apart.
 */
export function restoreBackup(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  text: string,
): { ok: true; added: string } | { ok: false; error: BackupError } {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return { ok: false, error: "not-a-backup" };
  }
  const read = fromPayload(payload);
  if (!read.ok) return { ok: false, error: read.error === "not-a-code" ? "not-a-backup" : read.error };
  if (holdsNothing(read.moved)) return { ok: false, error: "nothing" };
  const plan = planMove(storage, read.moved);
  if (!applyMove(storage, plan)) return { ok: false, error: "failed" };
  return { ok: true, added: describeAdded(plan) };
}

/** Whether there is something to lose: a trip, a saved place or a ticket date. */
export function worthKeeping(storage: Get): boolean {
  const moved = collect(storage);
  return Boolean(moved.history || (moved.places && countPlaces(moved.places) > 0) || moved.settings?.ticketTo);
}

let askedToKeep = false;

/**
 * Asks the browser to keep this site's storage when it clears space (StorageManager.persist),
 * once per page, where it can. Nothing waits for the answer, nothing is shown, nothing is kept.
 */
export function askToKeepData(manager: { persist?: () => Promise<boolean> } | undefined = globalThis.navigator?.storage): void {
  if (askedToKeep || typeof manager?.persist !== "function") return;
  askedToKeep = true;
  try {
    void manager.persist().catch(() => {});
  } catch {
    // Not allowed here: the data is kept as before.
  }
}

/** Once there is something worth keeping, ask the browser to keep it; storage blocked, nothing. */
export function keepDataIfWorth(storage: Get): void {
  if (askedToKeep) return;
  try {
    if (worthKeeping(storage)) askToKeepData();
  } catch {
    // Storage blocked: nothing kept to ask about.
  }
}
