// DB FaSta (Station Facilities Status) on the DB API Marketplace, asked by our server only (keys in
// DB_CLIENT_ID and DB_API_KEY, never sent to the phone, never logged). One request brings every
// elevator in our area with its state, kept 5 minutes, asked only when something needs it (a route
// search, a new route on the way, a trip's check) and never on a timer. Without keys, over the day's
// limit, failing or slow, there is simply no status: the app is as with OpenStreetMap alone
// (v0.5.1). Kept apart from lib/server so the tests can give it their own fetch, keys and clock.

import { dailyLimit } from "./daily-limit";
import type { ElevatorData } from "./elevators";
import { COVERAGE, matchFacilities, parseFacilities, type ElevatorStates, type Facility } from "./elevator-status";

export const FASTA_BASE_URL = "https://apis.deutschebahn.com/db-api-marketplace/apis/fasta/v2";
/** The states, kept this long: every search and trip check within it asks nothing. */
export const FASTA_TTL_MS = 5 * 60_000;
/** At most this many requests a day (UTC); one every 5 minutes all day long is 288. */
export const FASTA_DAILY_LIMIT = 400;
/** As BRouter's: a search waits for it alongside Transitous, a trip check in the background. */
export const FASTA_TIMEOUT_MS = 4000;
/** After a failure, no new try for this long: a FaSta outage must not slow every search. */
const RETRY_AFTER_MS = 60_000;

export interface FastaSnapshot {
  facilities: Facility[];
  states: ElevatorStates;
  fetchedAt: number;
  /** Asked for our area only (`area`), rather than for all of Germany and filtered here. */
  byArea: boolean;
}

export interface FastaOptions {
  /** Read on each ask: none means no FaSta at all. */
  keys: () => { clientId?: string; apiKey?: string };
  data: ElevatorData;
  fetch?: typeof fetch;
  userAgent?: string;
  now?: () => number;
  limit?: number;
  log?: (line: string) => void;
}

class HttpFailure extends Error {
  readonly status: number;
  constructor(status: number) {
    super();
    this.status = status;
  }
}

export function fastaSource({ keys, data, fetch: get = fetch, userAgent, now = Date.now, limit = FASTA_DAILY_LIMIT, log = () => {} }: FastaOptions) {
  const counter = dailyLimit({ fasta: limit });
  const today = () => new Date(now()).toISOString().slice(0, 10);
  let snapshot: FastaSnapshot | null = null;
  let failedAt = -Infinity;
  let inFlight: Promise<FastaSnapshot | null> | null = null;
  // The `area` filter, until FaSta says it doesn't take it.
  let byArea = true;
  let calls = 0;
  // Why the last request failed ("status 401", "TimeoutError"), for the status check: never the keys.
  let lastError: { reason: string; at: string } | null = null;

  async function request(clientId: string, apiKey: string): Promise<Response | null> {
    const number = counter.take("fasta", today());
    if (number === null) return null;
    calls = number;
    log(`[fasta] call #${number} today (cache miss)`);
    const params = new URLSearchParams({ type: "ELEVATOR" });
    if (byArea) params.set("area", [COVERAGE.west, COVERAGE.south, COVERAGE.east, COVERAGE.north].join(","));
    return get(`${FASTA_BASE_URL}/facilities?${params}`, {
      headers: { "DB-Client-Id": clientId, "DB-Api-Key": apiKey, Accept: "application/json", ...(userAgent ? { "User-Agent": userAgent } : {}) },
      signal: AbortSignal.timeout(FASTA_TIMEOUT_MS),
      cache: "no-store",
    });
  }

  async function load(clientId: string, apiKey: string): Promise<FastaSnapshot | null> {
    try {
      let res = await request(clientId, apiKey);
      if (res?.status === 400 && byArea) {
        // The area filter refused: all of Germany, filtered here, from now on.
        log("[fasta] area filter refused, asking without it");
        byArea = false;
        res = await request(clientId, apiKey);
      }
      if (!res) return null;
      if (!res.ok) throw new HttpFailure(res.status);
      const facilities = parseFacilities(await res.json());
      snapshot = { facilities, states: matchFacilities(data, facilities), fetchedAt: now(), byArea };
      return snapshot;
    } catch (caught) {
      failedAt = now();
      // Only our own HTTP status and fixed error labels may leave the request boundary.
      const reason = caught instanceof HttpFailure ? `status ${caught.status}`
        : caught instanceof Error && ["TimeoutError", "AbortError", "TypeError", "SyntaxError"].includes(caught.name) ? caught.name
        : "failed";
      lastError = { reason, at: new Date(failedAt).toISOString() };
      log(`[fasta] no status: ${reason}`);
      return null;
    }
  }

  return {
    /** The states now, from the cache or one request; null without keys or on any trouble. */
    async snapshot(): Promise<FastaSnapshot | null> {
      const { clientId, apiKey } = keys();
      if (!clientId || !apiKey) return null;
      const at = now();
      if (snapshot && at - snapshot.fetchedAt < FASTA_TTL_MS) return snapshot;
      if (at - failedAt < RETRY_AFTER_MS) return null;
      inFlight ??= load(clientId, apiKey).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
    /** Whether keys are set, the requests made today and the last failure: for the status check, never the keys. */
    info: () => ({ keys: Boolean(keys().clientId && keys().apiKey), callsToday: calls, ...(lastError ? { lastError } : {}) }),
  };
}
