// One round of sync (v0.6): fetch the locked copy, unlock it, merge it with this phone's data, write
// here what changed, and put the merged copy back with the version it was based on. Another phone
// put first (409): fetch, merge and put again. Never during a trip; on any trouble, nothing here
// changes and the app goes on as without sync.

import { storeHistory } from "./history";
import { collect } from "./move-data";
import { NO_SAVED_PLACES, parseSavedPlaces, SAVED_PLACES_KEY } from "./saved-places";
import { SETTINGS_KEY } from "./settings";
import { stableJson } from "./stable-json";
import { lock, unlock, type Locked } from "./sync-crypto";
import { EMPTY_SYNC, fromSyncPayload, mergeSync, toSyncPayload, type SyncData } from "./sync-merge";
import { readSyncState, readTombstones, writeSyncState, writeTombstones, type SyncState } from "./sync-state";

/** The largest copy our server takes (the routes check it again). */
export const MAX_BLOB_BYTES = 5_000_000;
/** Rounds of fetch, merge and put before giving up for now, when other phones keep putting first. */
const MAX_TRIES = 3;

/** The locked copy as our server keeps it. */
export interface Remote extends Locked {
  version: number;
}

/** Our server's /api/sync, or a stand-in. Rejects when it can't be reached. */
export interface SyncApi {
  get(): Promise<Remote | null>;
  put(locked: Locked & { size: number }, ifVersion: number): Promise<{ ok: true; version: number } | { ok: false; conflict: true }>;
}

export type SyncError = "cancelled" | "trip" | "offline" | "wrong-key" | "newer" | "too-big" | "busy";
export type SyncResult = { ok: true; changedHere: boolean; at: number } | { ok: false; error: SyncError };

type Storage3 = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** This phone's data as sync sees it: what a backup holds, without the choices, and the deletions. */
export function readLocal(storage: Storage3, state: SyncState, nowMs: number): SyncData {
  const moved = collect(storage);
  // A backup omits empty collections. Sync still needs their visibility timestamps.
  try {
    moved.places = parseSavedPlaces(JSON.parse(storage.getItem(SAVED_PLACES_KEY) ?? "null")) ?? moved.places;
  } catch {
    // Keep collect's checked fallback for old or damaged storage.
  }
  return {
    ...(moved.settings ? { settings: moved.settings } : {}),
    ...(moved.places ? { places: moved.places } : {}),
    history: moved.history ?? [],
    tombstones: readTombstones(storage, state.userId, nowMs),
  };
}

/** What the merge changed, written here as the app writes it, without new timestamps. Whether anything was. */
function writeLocal(storage: Storage3, before: SyncData, merged: SyncData): boolean {
  let changed = false;
  const differs = (a: unknown, b: unknown) => stableJson(a) !== stableJson(b);
  if (merged.settings && differs(before.settings, merged.settings)) {
    storage.setItem(SETTINGS_KEY, JSON.stringify(merged.settings));
    changed = true;
  }
  if (differs(before.places, merged.places)) {
    storage.setItem(SAVED_PLACES_KEY, JSON.stringify(merged.places ?? NO_SAVED_PLACES));
    changed = true;
  }
  if (differs(before.history, merged.history)) {
    storeHistory(merged.history, storage);
    changed = true;
  }
  return changed;
}

export async function syncOnce({
  storage,
  api,
  state,
  cryptoKey,
  nowMs,
  tripRunning,
  isCurrent = () => true,
}: {
  storage: Storage3;
  api: SyncApi;
  state: SyncState;
  cryptoKey: CryptoKey;
  nowMs: number;
  tripRunning: boolean | (() => boolean);
  /** Invalidated by sign-out, even if the same account signs back in. */
  isCurrent?: () => boolean;
}): Promise<SyncResult> {
  function stopped(): SyncResult | null {
    const current = readSyncState(storage);
    if (!isCurrent() || current?.userId !== state.userId || current.key !== state.key) return { ok: false, error: "cancelled" };
    return (typeof tripRunning === "function" ? tripRunning() : tripRunning) ? { ok: false, error: "trip" } : null;
  }
  const initial = stopped();
  if (initial) return initial;
  let changedHere = false;
  try {
    for (let i = 0; i < MAX_TRIES; i++) {
      const beforeFetch = stopped();
      if (beforeFetch) return beforeFetch;
      const remote = await api.get();
      const afterFetch = stopped();
      if (afterFetch) return afterFetch;
      let there: SyncData = EMPTY_SYNC;
      if (remote) {
        const opened = await unlock(cryptoKey, remote);
        const afterUnlock = stopped();
        if (afterUnlock) return afterUnlock;
        if (!opened.ok) return { ok: false, error: "wrong-key" };
        const read = fromSyncPayload(opened.data);
        if (!read.ok) return { ok: false, error: read.error === "newer" ? "newer" : "wrong-key" };
        there = read.data;
      }
      const here = readLocal(storage, state, nowMs);
      const merged = mergeSync(here, there, nowMs);
      const payload = toSyncPayload(merged);
      let version = remote?.version ?? 0;
      const up = !remote || stableJson(payload) !== stableJson(toSyncPayload(there));
      if (up) {
        const locked = await lock(cryptoKey, payload);
        const afterLock = stopped();
        if (afterLock) return afterLock;
        if (locked.size > MAX_BLOB_BYTES) return { ok: false, error: "too-big" };
        // Encryption yields to the UI: an edit or deletion meanwhile needs a fresh merge.
        if (stableJson(readLocal(storage, state, nowMs)) !== stableJson(here)) continue;
        const put = await api.put(locked, version);
        const afterPut = stopped();
        if (afterPut) return afterPut;
        if (!put.ok) continue;
        version = put.version;
        // The upload can yield too. Never replace a newer local edit with its old snapshot.
        if (stableJson(readLocal(storage, state, nowMs)) !== stableJson(here)) continue;
      }
      changedHere = writeLocal(storage, here, merged) || changedHere;
      writeTombstones(storage, state.userId, merged.tombstones, nowMs);
      writeSyncState(storage, { ...state, lastVersion: version, lastSyncedAt: nowMs });
      return { ok: true, changedHere, at: nowMs };
    }
    return { ok: false, error: "busy" };
  } catch {
    return { ok: false, error: "offline" };
  }
}
