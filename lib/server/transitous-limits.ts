// Calls to Transitous a day, per kind, counted on our server (lib/server/transitous.ts).
// Transitous counts more than 720 /plan requests in 24 hours as heavy use (docs/decisions.md
// T1); plan, least, compare and departures together stay under that, with room to spare.
export const DAILY_LIMITS = {
  /** The main search: one per Find route, re-route or New route. */
  plan: 300,
  /** Least cycling, a second /plan on most searches; its own limit, so it never takes the main search's. */
  least: 200,
  /** One /plan per trip, on Start, for the history's time saved. */
  compare: 30,
  /** /stoptimes, only by hand: a train leg opened, or a station tapped on the map. */
  departures: 150,
  /** Address search, another endpoint, not a route. */
  geocode: 1_000,
} as const;

/** The most route and timetable calls (everything but address search) a day can bring. */
export const ROUTE_CALLS_A_DAY = DAILY_LIMITS.plan + DAILY_LIMITS.least + DAILY_LIMITS.compare + DAILY_LIMITS.departures;
