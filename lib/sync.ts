// One round of sync (v0.6): fetch the locked copy, unlock it, merge it with this phone's data, write
// here what changed, and put the merged copy back with the version it was based on. Another phone
// put first (409): fetch, merge and put again. Never during a trip; on any trouble, nothing here
// changes and the app goes on as without sync.

import { PREF_DEFAULTS } from "./device-prefs";
import { storeHistory } from "./history";
import { collect } from "./move-data";
import { NO_SAVED_PLACES, SAVED_PLACES_KEY } from "./saved-places";
import { SETTINGS_KEY } from "./settings";
import { stableJson } from "./stable-json";
import { lock, unlock, type Locked } from "./sync-crypto";
import { EMPTY_SYNC, fromSyncPayload, mergeSync, SYNCED_PREFS, toSyncPayload, type SyncData } from "./sync-merge";
import { writeSyncState, type SyncState } from "./sync-state";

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

export type SyncError = "trip" | "offline" | "wrong-key" | "newer" | "too-big" | "busy";
export type SyncResult = { ok: true; changedHere: boolean; at: number } | { ok: false; error: SyncError };

type Storage3 = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** This phone's data as sync sees it: what a backup holds, the choices with when they last changed, the deletions. */
export function readLocal(storage: Storage3, state: SyncState, nowMs: number): SyncData {
  const moved = collect(storage);
  const prefs: SyncData["prefs"] = {};
  for (const key of SYNCED_PREFS) {
    const value = moved.prefs[key] ?? PREF_DEFAULTS[key];
    const known = state.prefs?.[key];
    // Changed here since the last round: now; as then: then; never synced: not known.
    prefs[key] = { value, at: !known ? 0 : known.value === value ? known.at : nowMs };
  }
  return {
    ...(moved.settings ? { settings: moved.settings } : {}),
    ...(moved.places ? { places: moved.places } : {}),
    history: moved.history ?? [],
    prefs,
    tombstones: state.tombstones,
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
  for (const key of SYNCED_PREFS) {
    const value = merged.prefs[key]?.value;
    if (value !== undefined && value !== (before.prefs[key]?.value ?? PREF_DEFAULTS[key])) {
      storage.setItem(key, value);
      changed = true;
    }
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
}: {
  storage: Storage3;
  api: SyncApi;
  state: SyncState;
  cryptoKey: CryptoKey;
  nowMs: number;
  tripRunning: boolean;
}): Promise<SyncResult> {
  if (tripRunning) return { ok: false, error: "trip" };
  let changedHere = false;
  try {
    for (let i = 0; i < MAX_TRIES; i++) {
      const remote = await api.get();
      let there: SyncData = EMPTY_SYNC;
      if (remote) {
        const opened = await unlock(cryptoKey, remote);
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
        if (locked.size > MAX_BLOB_BYTES) return { ok: false, error: "too-big" };
        // Written here first: a 409 merges again from this, and a merge twice changes nothing.
        changedHere = writeLocal(storage, here, merged) || changedHere;
        state = { ...state, tombstones: merged.tombstones, prefs: merged.prefs };
        writeSyncState(storage, state);
        const put = await api.put(locked, version);
        if (!put.ok) continue;
        version = put.version;
      } else {
        changedHere = writeLocal(storage, here, merged) || changedHere;
      }
      writeSyncState(storage, { ...state, lastVersion: version, lastSyncedAt: nowMs, tombstones: merged.tombstones, prefs: merged.prefs });
      return { ok: true, changedHere, at: nowMs };
    }
    return { ok: false, error: "busy" };
  } catch {
    return { ok: false, error: "offline" };
  }
}
