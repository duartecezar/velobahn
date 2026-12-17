// What syncs, and how two copies become one (v0.6, roadmap 2026-12-18). The payload is the backup's
// own format (lib/move-data.ts: toPayload, fromPayload), plus deletions as tombstones and when the
// two planner choices changed. Trips merge by id; saved places, lists and fixed places by id, the
// last change winning; the settings as one; a tombstone beats any record older than it and is kept
// 90 days. On a tie, and for order, the synced copy wins, so phones agree after one round.

import { DEVICE_PREFS } from "./device-prefs";
import { kept, type TripRecord } from "./history";
import { fromPayload, toPayload, type Moved } from "./move-data";
import { NO_SAVED_PLACES, OPTIONAL_SLOTS, parseSavedPlaces, SLOTS, type SavedPlaces } from "./saved-places";
import type { Settings } from "./settings";
import { isTime } from "./stable-json";

/** How long a deletion is remembered: a phone away longer than this may bring a deleted place back. */
export const TOMBSTONE_DAYS = 90;
const DAY_MS = 86_400_000;
/** The planner's first option and Bike only or Bike + train travel; the map's 3D and network are this phone's. */
export const SYNCED_PREFS: readonly string[] = [DEVICE_PREFS.firstProfile, DEVICE_PREFS.rideMode];

/** A deletion: "place:<id>", "list:<id>" or "trip:<id>", and when. */
export interface Tombstone {
  id: string;
  at: number;
}

export interface SyncData {
  settings?: Settings;
  places?: SavedPlaces;
  /** Newest first. */
  history: TripRecord[];
  /** The synced choices by their key, with when they were last changed (0: not known). */
  prefs: Record<string, { value: string; at: number }>;
  tombstones: Tombstone[];
}

export const EMPTY_SYNC: SyncData = Object.freeze({ history: [], prefs: {}, tombstones: [] }) as SyncData;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const changedAt = (x: { updatedAt?: number }) => x.updatedAt ?? 0;

/** The one changed last; on a tie, the copy's (`there`). */
function newer<T>(here: T | undefined, there: T | undefined, at: (x: T) => number): T | undefined {
  if (here === undefined) return there;
  if (there === undefined) return here;
  return at(here) > at(there) ? here : there;
}

/** Deleted after (or when) it was last changed. */
const gone = (tombs: ReadonlyMap<string, number>, id: string, at: number) => (tombs.get(id) ?? -1) >= at;

/** By id, the last change winning: in the copy's order, then those only here. */
function byId<T extends { id: string; updatedAt?: number }>(here: readonly T[], there: readonly T[], kind: string, tombs: ReadonlyMap<string, number>): T[] {
  const mine = new Map(here.map((e) => [e.id, e]));
  const theirs = new Map(there.map((e) => [e.id, e]));
  const out: T[] = [];
  const seen = new Set<string>();
  for (const e of [...there, ...here]) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const winner = newer(mine.get(e.id), theirs.get(e.id), changedAt)!;
    if (!gone(tombs, `${kind}:${e.id}`, changedAt(winner))) out.push(winner);
  }
  return out;
}

function mergePlaces(here: SavedPlaces | undefined, there: SavedPlaces | undefined, tombs: ReadonlyMap<string, number>): SavedPlaces | undefined {
  if (!here && !there) return undefined;
  const h = here ?? NO_SAVED_PLACES;
  const t = there ?? NO_SAVED_PLACES;
  const next: SavedPlaces = { places: byId(h.places, t.places, "place", tombs), lists: byId(h.lists, t.lists, "list", tombs) };
  for (const slot of SLOTS) {
    const winner = newer(h[slot], t[slot], changedAt);
    if (winner && !gone(tombs, `place:${slot}`, changedAt(winner))) next[slot] = winner;
  }
  const hAt = h.shownUpdatedAt ?? 0;
  const tAt = t.shownUpdatedAt ?? 0;
  // Never changed on either phone since sync came: both phones' together, as a move does.
  const shown = hAt === 0 && tAt === 0 ? OPTIONAL_SLOTS.filter((s) => h.shownSlots?.includes(s) || t.shownSlots?.includes(s)) : ((hAt > tAt ? h : t).shownSlots ?? []);
  if (shown.length > 0) next.shownSlots = [...shown];
  if (hAt || tAt) next.shownUpdatedAt = Math.max(hAt, tAt);
  // As on loading: a place in a list that is gone stays, out of the list.
  return parseSavedPlaces(next) ?? undefined;
}

/** One trip from both phones: its work mark from the one marked last, anything found on either (addresses) kept. */
function oneTrip(here: TripRecord | undefined, there: TripRecord | undefined): TripRecord {
  if (!here || !there) return (here ?? there)!;
  const base = (here.workAt ?? 0) > (there.workAt ?? 0) ? here : there;
  const { work: _w, workAt: _a, ...rest } = base === here ? there : here;
  return { ...rest, ...base };
}

function mergeTrips(here: readonly TripRecord[], there: readonly TripRecord[], tombs: ReadonlyMap<string, number>): TripRecord[] {
  const mine = new Map(here.map((r) => [r.id, r]));
  const theirs = new Map(there.map((r) => [r.id, r]));
  const out: TripRecord[] = [];
  for (const id of new Set([...theirs.keys(), ...mine.keys()])) {
    const trip = oneTrip(mine.get(id), theirs.get(id));
    if (!gone(tombs, `trip:${id}`, trip.workAt ?? Date.parse(trip.endedAt))) out.push(trip);
  }
  return kept(out);
}

function mergeSettings(here: Settings | undefined, there: Settings | undefined): Settings | undefined {
  const winner = newer(here, there, (s) => s.settingsUpdatedAt ?? 0);
  if (!winner) return undefined;
  // The backup's dates are this phone's own.
  const { lastBackupAt: _l, backupReminderClosedAt: _b, ...synced } = winner;
  return {
    ...synced,
    ...(here?.lastBackupAt ? { lastBackupAt: here.lastBackupAt } : {}),
    ...(here?.backupReminderClosedAt ? { backupReminderClosedAt: here.backupReminderClosedAt } : {}),
  };
}

function mergeTombstones(here: readonly Tombstone[], there: readonly Tombstone[], nowMs: number): Tombstone[] {
  const latest = new Map<string, number>();
  for (const t of [...there, ...here]) latest.set(t.id, Math.max(latest.get(t.id) ?? 0, t.at));
  const from = nowMs - TOMBSTONE_DAYS * DAY_MS;
  return [...latest].filter(([, at]) => at >= from).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([id, at]) => ({ id, at }));
}

/** This phone's data (`here`) and the synced copy (`there`) as one. */
export function mergeSync(here: SyncData, there: SyncData, nowMs: number): SyncData {
  const tombstones = mergeTombstones(here.tombstones, there.tombstones, nowMs);
  const tombs = new Map(tombstones.map((t) => [t.id, t.at]));
  const settings = mergeSettings(here.settings, there.settings);
  const places = mergePlaces(here.places, there.places, tombs);
  const prefs: SyncData["prefs"] = {};
  for (const key of new Set([...Object.keys(there.prefs), ...Object.keys(here.prefs)])) prefs[key] = newer(here.prefs[key], there.prefs[key], (p) => p.at)!;
  return {
    ...(settings ? { settings } : {}),
    ...(places ? { places } : {}),
    history: mergeTrips(here.history, there.history, tombs),
    prefs,
    tombstones,
  };
}

/** What goes inside the lock: the backup's format, without this phone's backup dates, plus tombstones and the choices' times. */
export function toSyncPayload(data: SyncData): Record<string, unknown> {
  const synced = Object.entries(data.prefs).filter(([key]) => SYNCED_PREFS.includes(key));
  const moved: Moved = { prefs: Object.fromEntries(synced.map(([key, p]) => [key, p.value])) };
  if (data.settings) {
    const { lastBackupAt: _l, backupReminderClosedAt: _b, ...settings } = data.settings;
    moved.settings = settings;
  }
  if (data.places) moved.places = data.places;
  if (data.history.length > 0) moved.history = data.history;
  return { ...toPayload(moved), prefsAt: Object.fromEntries(synced.map(([key, p]) => [key, p.at])), tombstones: data.tombstones };
}

export type PayloadError = "newer" | "not-a-copy";

/** The copy unlocked, checked as the app checks its own storage (fromPayload); damaged tombstones dropped one at a time. */
export function fromSyncPayload(payload: unknown): { ok: true; data: SyncData } | { ok: false; error: PayloadError } {
  if (!isRecord(payload)) return { ok: false, error: "not-a-copy" };
  const read = fromPayload(payload);
  if (!read.ok && read.error !== "nothing") return { ok: false, error: read.error === "newer" ? "newer" : "not-a-copy" };
  const moved: Moved = read.ok ? read.moved : { prefs: {} };
  const times = isRecord(payload.prefsAt) ? payload.prefsAt : {};
  const prefs: SyncData["prefs"] = {};
  for (const key of SYNCED_PREFS) {
    const value = moved.prefs[key];
    if (value) prefs[key] = { value, at: isTime(times[key]) ? times[key] : 0 };
  }
  const tombstones = (Array.isArray(payload.tombstones) ? payload.tombstones : [])
    .filter((t): t is Tombstone => isRecord(t) && typeof t.id === "string" && t.id.length > 0 && t.id.length <= 300 && isTime(t.at))
    .map(({ id, at }) => ({ id, at }));
  return {
    ok: true,
    data: {
      ...(moved.settings ? { settings: moved.settings } : {}),
      ...(moved.places ? { places: moved.places } : {}),
      history: moved.history ?? [],
      prefs,
      tombstones,
    },
  };
}
