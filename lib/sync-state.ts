// Sync's own entries in this browser's storage (v0.6), the only new keys. The first holds the account
// (id and email), the sync key, the copy's version this phone last saw, when it last synced, and the
// sign-in session (lib/sync-auth.ts). Sign out removes it only: the trips, places and settings stay
// on the phone. The second holds the deletions to pass on, for the account they were made under:
// they outlive sign out, so signing in again to that account can't bring a deleted item back.

import { normalizeSyncKey } from "./sync-crypto";
import { isTime } from "./stable-json";
import { TOMBSTONE_DAYS, type Tombstone } from "./sync-merge";

export const SYNC_KEY = "bike-project:sync:v1";
export const TOMBSTONES_KEY = "bike-project:sync-tombstones:v1";
const DAY_MS = 86_400_000;

/** Sync is on: signed in, with the sync key. */
export interface SyncState {
  userId: string;
  email: string;
  key: string;
  lastVersion: number;
  lastSyncedAt?: number;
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


/** Sync as kept here, checked; null while it is off (signed out, or no sync key yet). */
export function readSyncState(storage: Get): SyncState | null {
  const e = readSyncEntry(storage);
  const key = typeof e.key === "string" ? normalizeSyncKey(e.key) : null;
  if (typeof e.userId !== "string" || e.userId === "" || typeof e.email !== "string" || !key) return null;
  return {
    userId: e.userId,
    email: e.email,
    key,
    lastVersion: typeof e.lastVersion === "number" && Number.isSafeInteger(e.lastVersion) && e.lastVersion >= 0 ? e.lastVersion : 0,
    ...(isTime(e.lastSyncedAt) ? { lastSyncedAt: e.lastSyncedAt } : {}),
  };
}

/** Sync on: the account and its key kept, the first round to come. */
export function startSync(storage: Set, state: SyncState): boolean {
  return patchSyncEntry(storage, { ...state });
}

/** A round's progress, only while sync is still on for this account and key: a sign-out meanwhile wins. */
export function writeSyncState(storage: Set, state: SyncState): boolean {
  const now = readSyncState(storage);
  if (!now || now.userId !== state.userId || now.key !== state.key) return false;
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

/** This account's deletions, the last 90 days'; damaged ones dropped one at a time. */
export function readTombstones(storage: Get, userId: string, nowMs: number): Tombstone[] {
  let kept: unknown;
  try {
    kept = JSON.parse(storage.getItem(TOMBSTONES_KEY) ?? "null");
  } catch {
    return [];
  }
  if (!isRecord(kept) || kept.userId !== userId || !Array.isArray(kept.tombstones)) return [];
  const from = nowMs - TOMBSTONE_DAYS * DAY_MS;
  return kept.tombstones
    .filter((t): t is Tombstone => isRecord(t) && typeof t.id === "string" && t.id.length > 0 && isTime(t.at) && t.at >= from)
    .map(({ id, at }) => ({ id, at }));
}

export function writeTombstones(storage: Set, userId: string, tombstones: readonly Tombstone[], nowMs: number): void {
  const from = nowMs - TOMBSTONE_DAYS * DAY_MS;
  try {
    storage.setItem(TOMBSTONES_KEY, JSON.stringify({ userId, tombstones: tombstones.filter((t) => t.at >= from) }));
  } catch {
    // Storage full or blocked: the deletion is lost, the item may come back from another phone.
  }
}

/** The account is gone: its deletions have no one left to tell. */
export function clearTombstones(storage: Pick<Storage, "removeItem">): void {
  try {
    storage.removeItem(TOMBSTONES_KEY);
  } catch {
    // Storage blocked: nothing was kept anyway.
  }
}

/** Deletions to pass on: only while sync is on. Without it there is no one to tell. */
export function addTombstones(storage: Set, ids: readonly string[], nowMs: number): void {
  if (ids.length === 0) return;
  const state = readSyncState(storage);
  if (!state) return;
  const others = readTombstones(storage, state.userId, nowMs).filter((t) => !ids.includes(t.id));
  writeTombstones(storage, state.userId, [...others, ...ids.map((id) => ({ id, at: nowMs }))], nowMs);
}
