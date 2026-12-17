// The one sync client of this page (lib/sync-client.ts), with the browser's storage, the sign-in
// and our server; null on the server's render and where sync isn't offered.

import { browserSyncAuth } from "./sync-auth";
import { createSyncClient, type SyncClient } from "./sync-client";

let client: SyncClient | null | undefined;
let tripProbe: () => boolean = () => false;

/** Planner says whether a trip runs: no round then. */
export function setTripProbe(probe: () => boolean): void {
  tripProbe = probe;
}

export function appSync(): SyncClient | null {
  if (typeof window === "undefined") return null;
  if (client === undefined) {
    const auth = browserSyncAuth();
    client = auth && createSyncClient({ storage: window.localStorage, auth, fetch: (url, init) => window.fetch(url, init), tripRunning: () => tripProbe() });
  }
  return client;
}
