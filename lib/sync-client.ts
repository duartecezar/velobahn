// The app's side of sync (v0.6): turning it on, rounds and when they run, and what the Settings
// group shows. A round runs on opening the app, back in the foreground after 5 min, 10 s after a
// change here, right after a trip and on "Sync now"; never while a trip runs. Any trouble pauses
// sync and nothing else: the phone keeps working with its own data.

import { normalizeSyncKey, cryptoKeyFor, newSyncKey, unlock } from "./sync-crypto";
import { syncOnce, type Remote, type SyncApi, type SyncResult } from "./sync";
import { clearSyncState, clearTombstones, patchSyncEntry, readSyncEntry, readSyncState, startSync } from "./sync-state";

/** A change here starts a round after this long, so a burst of changes is one round. */
export const AFTER_CHANGE_MS = 10_000;
/** Back in the foreground, a round when the last was this long ago. */
export const FOREGROUND_EVERY_MS = 5 * 60_000;
/** How long a request to our server may take. */
const REQUEST_WAIT_MS = 20_000;
/** Signing out waits this long at most for a last round. */
export const SIGN_OUT_WAIT_MS = 5_000;

export type AuthError = "wrong-code" | "offline" | "wait" | "failed";

/** The sign-in service (lib/sync-auth.ts), or a stand-in. */
export interface SyncAuth {
  sendCode(email: string): Promise<{ ok: true } | { ok: false; error: AuthError }>;
  verifyCode(email: string, code: string): Promise<{ ok: true; userId: string } | { ok: false; error: AuthError }>;
  /** The current token, refreshed when needed; null when signed out. */
  token(): Promise<string | null>;
  /** Signed out on this phone only. */
  signOut(): Promise<void>;
}

export type PauseReason = "offline" | "newer" | "too-big" | "wrong-key";
export type SyncStatus = { kind: "off" } | { kind: "syncing" } | { kind: "synced"; at: number } | { kind: "paused"; reason: PauseReason };

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

class SignedOut extends Error {}

export function createSyncClient({
  storage,
  auth,
  fetch,
  tripRunning,
  online = () => globalThis.navigator?.onLine !== false,
}: {
  storage: Store;
  auth: SyncAuth;
  fetch: Fetch;
  tripRunning: () => boolean;
  /** Whether the phone has a connection, as far as it knows. */
  online?: () => boolean;
}) {
  let status: SyncStatus | null = null;
  const listeners = new Set<() => void>();
  const changedListeners = new Set<() => void>();
  let running: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let keyFor: { text: string; userId: string; key: Promise<CryptoKey> } | null = null;
  /** The copy found at sign-in, to check a typed key against. */
  let found: Remote | null = null;
  let generation = 0;

  function setStatus(next: SyncStatus) {
    status = next;
    for (const fn of listeners) fn();
  }

  /** As stored, until a round or a sign-in changes it; the same object each time, for React. */
  function current(): SyncStatus {
    if (!status) {
      const state = readSyncState(storage);
      status = !state ? { kind: "off" } : state.lastSyncedAt ? { kind: "synced", at: state.lastSyncedAt } : { kind: "syncing" };
    }
    return status;
  }

  async function request(token: string, url: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(REQUEST_WAIT_MS) });
    if (res.status === 401) throw new SignedOut();
    return res;
  }

  function api(token: string): SyncApi & { signedOut: boolean } {
    const self = {
      signedOut: false,
      async get(): Promise<Remote | null> {
        try {
          const res = await request(token, "/api/sync");
          if (!res.ok) throw new Error(`status ${res.status}`);
          const { blob } = (await res.json()) as { blob: Remote | null };
          return blob && { version: blob.version, iv: blob.iv, ciphertext: blob.ciphertext };
        } catch (caught) {
          if (caught instanceof SignedOut) self.signedOut = true;
          throw caught;
        }
      },
      async put(locked: { iv: string; ciphertext: string }, ifVersion: number) {
        try {
          const res = await request(token, "/api/sync", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ifVersion, iv: locked.iv, ciphertext: locked.ciphertext }),
          });
          if (res.status === 409) return { ok: false as const, conflict: true as const };
          if (!res.ok) throw new Error(`status ${res.status}`);
          return { ok: true as const, version: ((await res.json()) as { version: number }).version };
        } catch (caught) {
          if (caught instanceof SignedOut) self.signedOut = true;
          throw caught;
        }
      },
    };
    return self;
  }

  function cryptoKey(text: string, userId: string): Promise<CryptoKey> {
    if (keyFor?.text !== text || keyFor.userId !== userId) keyFor = { text, userId, key: cryptoKeyFor(text, userId) };
    return keyFor.key;
  }

  async function signOutHere() {
    clearTimeout(timer);
    generation++;
    clearSyncState(storage);
    // A round still running can't turn sync back on (writeSyncState), and the next starts afresh.
    running = null;
    try {
      await auth.signOut();
    } catch {
      // Signed out here anyway: the session lives in sync's entry, which goes.
    }
    clearSyncState(storage);
    keyFor = null;
    found = null;
    setStatus({ kind: "off" });
  }

  const PAUSED: Record<Exclude<Extract<SyncResult, { ok: false }>["error"], "trip" | "cancelled">, PauseReason> = {
    offline: "offline",
    busy: "offline",
    "wrong-key": "wrong-key",
    newer: "newer",
    "too-big": "too-big",
  };

  async function round(): Promise<void> {
    const state = readSyncState(storage);
    if (!state) return setStatus({ kind: "off" });
    if (tripRunning()) return;
    const started = generation;
    const isCurrent = () => {
      const current = readSyncState(storage);
      return generation === started && current?.userId === state.userId && current.key === state.key;
    };
    const before = current();
    setStatus({ kind: "syncing" });
    const token = await auth.token().catch(() => null);
    if (!isCurrent()) return;
    if (!token) return setStatus({ kind: "paused", reason: "offline" });
    const server = api(token);
    const result = await syncOnce({ storage, api: server, state, cryptoKey: await cryptoKey(state.key, state.userId), nowMs: Date.now(), tripRunning, isCurrent });
    if (!isCurrent() || (!result.ok && result.error === "cancelled")) return;
    if (server.signedOut) return signOutHere();
    if (result.ok) {
      setStatus({ kind: "synced", at: result.at });
      if (result.changedHere) for (const fn of changedListeners) fn();
    } else if (result.error === "trip") setStatus(before);
    else if (result.error !== "cancelled") setStatus({ kind: "paused", reason: PAUSED[result.error] });
  }

  /** A round now; one at a time. */
  function syncNow(): Promise<void> {
    clearTimeout(timer);
    if (!running) {
      const started: Promise<void> = round().finally(() => {
        if (running === started) running = null;
      });
      running = started;
    }
    return running;
  }

  return {
    status: current,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    /** After a round that changed the data here: the screens read it again. */
    onChanged(fn: () => void) {
      changedListeners.add(fn);
      return () => void changedListeners.delete(fn);
    },
    syncNow,
    /** Something changed here: a round in 10 s, unless another change comes first. */
    changedHere() {
      if (!readSyncState(storage)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void syncNow(), AFTER_CHANGE_MS);
    },
    /** Back in the foreground: a round if the last was 5 min ago or more. */
    syncIfStale(): Promise<void> {
      const state = readSyncState(storage);
      if (!state || Date.now() - (state.lastSyncedAt ?? 0) < FOREGROUND_EVERY_MS) return Promise.resolve();
      return syncNow();
    },

    sendCode: (email: string) => auth.sendCode(email.trim()),

    /** The code checked; then whether this account is new here (a new key) or has a copy (its key). */
    async verifyCode(email: string, code: string): Promise<{ ok: true; next: "new-key" | "enter-key" } | { ok: false; error: AuthError }> {
      const verified = await auth.verifyCode(email.trim(), code.replace(/\s+/g, ""));
      if (!verified.ok) return verified;
      patchSyncEntry(storage, { email: email.trim(), userId: verified.userId });
      return this.checkCopy();
    },

    /** Signed in but no key yet (the page was reloaded meanwhile): which step comes next. */
    async checkCopy(): Promise<{ ok: true; next: "new-key" | "enter-key" } | { ok: false; error: AuthError }> {
      const token = await auth.token().catch(() => null);
      if (!token) return { ok: false, error: "failed" };
      try {
        found = await api(token).get();
      } catch (caught) {
        if (caught instanceof SignedOut) await signOutHere();
        return { ok: false, error: caught instanceof SignedOut ? "failed" : "offline" };
      }
      return { ok: true, next: found ? "enter-key" : "new-key" };
    },

    /** Signed in, no key yet: the email it was for. */
    pendingEmail(): string | null {
      const entry = readSyncEntry(storage);
      return !readSyncState(storage) && typeof entry.userId === "string" && typeof entry.email === "string" ? entry.email : null;
    },

    newKey: newSyncKey,

    /** The first phone: sync on with the new key, and the first round. */
    async turnOnNew(key: string): Promise<{ ok: true } | { ok: false; error: PauseReason }> {
      const entry = readSyncEntry(storage);
      if (typeof entry.userId !== "string" || typeof entry.email !== "string" || !normalizeSyncKey(key)) return { ok: false, error: "offline" };
      startSync(storage, { userId: entry.userId, email: entry.email, key: normalizeSyncKey(key)!, lastVersion: 0 });
      await syncNow();
      const now = current();
      return now.kind === "paused" ? { ok: false, error: now.reason } : { ok: true };
    },

    /** Another phone made the copy: the key typed, checked by unlocking it, then sync on. */
    async turnOnExisting(text: string): Promise<{ ok: true } | { ok: false; error: PauseReason }> {
      const entry = readSyncEntry(storage);
      const key = normalizeSyncKey(text);
      if (typeof entry.userId !== "string" || typeof entry.email !== "string") return { ok: false, error: "offline" };
      if (!key) return { ok: false, error: "wrong-key" };
      if (!found) {
        const checked = await this.checkCopy();
        if (!checked.ok) return { ok: false, error: "offline" };
        if (!found) return this.turnOnNew(key);
      }
      if (!(await unlock(await cryptoKey(key, entry.userId), found)).ok) return { ok: false, error: "wrong-key" };
      startSync(storage, { userId: entry.userId, email: entry.email, key, lastVersion: 0 });
      await syncNow();
      const now = current();
      return now.kind === "paused" ? { ok: false, error: now.reason } : { ok: true };
    },

    /**
     * Sign out: first one last round, when online and for 5 s at most, so changes made here go up;
     * then sync's entry goes, with the session. The data and the deletions stay on this phone.
     */
    async signOut(): Promise<void> {
      if (readSyncState(storage) && online()) {
        let wait: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([syncNow(), new Promise<void>((done) => (wait = setTimeout(done, SIGN_OUT_WAIT_MS)))]);
        clearTimeout(wait);
      }
      await signOutHere();
    },

    /** The copy on our server and the account deleted; then signed out here. The data stays on this phone. */
    async deleteAccount(): Promise<{ ok: true } | { ok: false; error: "offline" }> {
      const token = await auth.token().catch(() => null);
      if (!token) return { ok: false, error: "offline" };
      try {
        const res = await request(token, "/api/sync/account", { method: "DELETE" });
        if (!res.ok) return { ok: false, error: "offline" };
      } catch {
        // A missing or expired session does not prove that the account was deleted.
        return { ok: false, error: "offline" };
      }
      await signOutHere();
      clearTombstones(storage);
      return { ok: true };
    },

    /** The sync key, for "Show sync key". */
    key: () => readSyncState(storage)?.key ?? null,
  };
}

export type SyncClient = ReturnType<typeof createSyncClient>;
