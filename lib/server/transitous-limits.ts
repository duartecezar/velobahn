// Calls to Transitous a day, per kind, counted on our server (lib/server/transitous.ts).
// Transitous counts more than 720 /plan requests in 24 hours as heavy use (docs/decisions.md
// T1); plan, least, compare, unflagged and departures together come to exactly that.
export const DAILY_LIMITS = {
  /** The main search: one per Find route, re-route or New route. */
  plan: 300,
  /** Least cycling, a second /plan on most searches; its own limit, so it never takes the main search's. */
  least: 200,
  /** One /plan per trip, on Start, for the history's time saved. */
  compare: 30,
  /**
   * A third /plan without the bike condition, only when neither search found a train: trains
   * the timetable doesn't say carry bikes (some tram lines). With the others, exactly 720.
   */
  unflagged: 40,
  /** /stoptimes, only by hand: a train leg opened, or a station tapped on the map. */
  departures: 150,
  /** Address search, another endpoint, not a route. */
  geocode: 1_000,
} as const;

/** The most route and timetable calls (everything but address search) a day can bring. */
export const ROUTE_CALLS_A_DAY =
  DAILY_LIMITS.plan + DAILY_LIMITS.least + DAILY_LIMITS.compare + DAILY_LIMITS.unflagged + DAILY_LIMITS.departures;

export type CallKind = keyof typeof DAILY_LIMITS;

/** Counts the calls of each kind per UTC day: the call's number today, or null once its limit is reached. */
export function dailyCounter(limits: Record<CallKind, number> = DAILY_LIMITS) {
  const counters = new Map<CallKind, { day: string; count: number }>();
  return (kind: CallKind, nowMs = Date.now()): number | null => {
    const day = new Date(nowMs).toISOString().slice(0, 10);
    const counter = counters.get(kind);
    const count = counter?.day === day ? counter.count : 0;
    if (count >= limits[kind]) return null;
    counters.set(kind, { day, count: count + 1 });
    return count + 1;
  };
}
