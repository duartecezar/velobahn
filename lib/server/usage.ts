import "server-only";

import { after } from "next/server";
import { error } from "@/lib/server/api-response";
import { ipLimit, jsonObject } from "@/lib/server/ip-limit";
import { COUNTS_PER_IP, MAX_NAMES_PER_DAY, startNames } from "@/lib/usage-counts";

// The daily usage counts on our server (v0.8.0, lib/usage-counts.ts): one added to each name, in
// the table daily_counts, one row per day and name. Nothing else is kept: no IP, no time of day.
// The table is passed in: Supabase on Vercel (lib/server/supabase.ts), a stand-in in the tests.

export interface CountDeps {
  /** One more for each name today; a name new today only while the day has fewer than `limit`. */
  add(names: string[], limit: number): Promise<void>;
  now?: () => number;
}

export const countsNotConfigured = () => error(503, "unavailable", "counts aren't set up on this server");

export function countRoutes(deps: CountDeps) {
  const perIp = ipLimit(COUNTS_PER_IP, deps.now);
  return {
    /** POST /api/count {profile, bike, elevators, stations}: one Start, sent only with the switch on. */
    async POST(request: Request): Promise<Response> {
      if (!perIp.take(request)) return error(429, "rate_limited", "too many counts today");
      const names = startNames(await jsonObject(request, 2000));
      if (!names) return error(400, "bad_request", "a profile, a bike, an elevator mode and up to 6 station names");
      await deps.add(names, MAX_NAMES_PER_DAY);
      return new Response(null, { status: 204 });
    },
  };
}

/**
 * Adds the names once the answer has gone (Next's after()), so the rider never waits on it; a
 * failure only loses the count. Outside a request (the tests), it runs at once instead.
 */
export function countLater(counts: () => Promise<CountDeps | null>, names: string[]): void {
  const run = async () => {
    try {
      const deps = await counts();
      await deps?.add(names, MAX_NAMES_PER_DAY);
    } catch {
      // A count lost; the search was answered.
    }
  };
  try {
    after(run);
  } catch {
    void run();
  }
}
