// Sync's own entry in this browser's storage (v0.6): the one new key. It holds the account (id and
// email), the sync key, the copy's version this phone last saw, when it last synced, the deletions
// to pass on, the planner choices as last synced, and the sign-in session (lib/sync-auth.ts). Sign
// out removes this entry only: the trips, places and settings stay on the phone.

import { normalizeSyncKey } from "./sync-crypto";
import { isTime } from "./stable-json";
import type { SyncData, Tombstone } from "./sync-merge";

export const SYNC_KEY = "bike-project:sync:v1";

/** Sync is on: signed in, with the sync key. */
export interface SyncState {
  userId: string;
  email: string;
  key: string;
  lastVersion: number;
  lastSyncedAt?: number;
  tombstones: Tombstone[];
  prefs?: SyncData["prefs"];
}

type Get = Pick<Storage, "getItem">;
type Set = Pick<Storage, "getItem" | "setItem">;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The whole entry, whatever it holds; {} when there is none or it can't be read. */
export function readSyncEntry(storage: Get): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(storage.getItem(SYNC_KEY) ?? "{}");
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

/** Part of the entry changed, the rest kept. False when the browser won't keep it. */
export function patchSyncEntry(storage: Set, patch: Record<string, unknown>): boolean {
  try {
    storage.setItem(SYNC_KEY, JSON.stringify({ ...readSyncEntry(storage), ...patch }));
    return true;
  } catch {
    return false;
  }
}

function readTombstones(v: unknown): Tombstone[] {
  return (Array.isArray(v) ? v : []).filter((t): t is Tombstone => isRecord(t) && typeof t.id === "string" && t.id.length > 0 && isTime(t.at)).map(({ id, at }) => ({ id, at }));
}

function readPrefs(v: unknown): SyncData["prefs"] | undefined {
  if (!isRecord(v)) return undefined;
  const prefs: SyncData["prefs"] = {};
  for (const [key, p] of Object.entries(v)) {
    if (isRecord(p) && typeof p.value === "string" && typeof p.at === "number" && Number.isFinite(p.at) && p.at >= 0) prefs[key] = { value: p.value, at: p.at };
  }
  return prefs;
}

/** Sync as kept here, checked; null while it is off (signed out, or no sync key yet). */
export function readSyncState(storage: Get): SyncState | null {
  const e = readSyncEntry(storage);
  const key = typeof e.key === "string" ? normalizeSyncKey(e.key) : null;
  if (typeof e.userId !== "string" || e.userId === "" || typeof e.email !== "string" || !key) return null;
  const prefs = readPrefs(e.prefs);
  return {
    userId: e.userId,
    email: e.email,
    key,
    lastVersion: typeof e.lastVersion === "number" && Number.isSafeInteger(e.lastVersion) && e.lastVersion >= 0 ? e.lastVersion : 0,
    ...(isTime(e.lastSyncedAt) ? { lastSyncedAt: e.lastSyncedAt } : {}),
    tombstones: readTombstones(e.tombstones),
    ...(prefs ? { prefs } : {}),
  };
}

export function writeSyncState(storage: Set, state: SyncState): boolean {
  return patchSyncEntry(storage, { ...state });
}

/** Sign out: this entry goes, the session with it; nothing else is touched. */
export function clearSyncState(storage: Pick<Storage, "removeItem">): void {
  try {
    storage.removeItem(SYNC_KEY);
  } catch {
    // Storage blocked: nothing was kept anyway.
  }
}

/** Deletions to pass on: only while sync is on. Without it there is no one to tell. */
export function addTombstones(storage: Set, ids: readonly string[], nowMs: number): void {
  if (ids.length === 0) return;
  const state = readSyncState(storage);
  if (!state) return;
  const others = state.tombstones.filter((t) => !ids.includes(t.id));
  patchSyncEntry(storage, { tombstones: [...others, ...ids.map((id) => ({ id, at: nowMs }))] });
}
