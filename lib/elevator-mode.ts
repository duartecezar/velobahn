// The elevator modes (docs/decisions.md P6, T3 step 4; v0.5.0): which routes a rider is offered,
// in what order, and what each says about its stations. The stations come with each route from our
// server (lib/elevators.ts, stationChecks), from OpenStreetMap, and since v0.5.2 whether its
// elevators work now (DB FaSta): a platform whose every elevator is out of service comes as stairs
// only, with those elevators. Required drops a route through a station with stairs only, Preferred
// moves it down, Doesn't matter checks nothing. Unknown never drops a route. No network here.

import type { ElevatorOut, Itinerary, Leg, PlanResponse, StationCheck, StationLeg } from "./contract";
import { rankProfiles, sameOption, TRAINS_UNDER_BIKE, withoutShortHops } from "./profiles";
import type { ElevatorMode } from "./settings";

/** Preferred: a route with stairs stays up only when it arrives this much earlier than the best without. */
export const STAIRS_WORTH_SEC = 10 * 60;
/** Required and Preferred: each transfer more must arrive this much earlier (another elevator to find). */
export const TRANSFER_WORTH_SEC = 5 * 60;

const stairs = (it: Itinerary) => (it.stations ?? []).filter((s) => s.access === "stairs");
const hasStairs = (it: Itinerary) => stairs(it).length > 0;
const cancelled = (it: Itinerary) => it.legs.some((l) => l.cancelled);

/** How much later an option is than another: arriving later, or (arriving by a time) leaving earlier. */
function laterSec(it: Itinerary, than: Itinerary, arriveBy: boolean): number {
  const ms = arriveBy ? Date.parse(than.startTime) - Date.parse(it.startTime) : Date.parse(it.endTime) - Date.parse(than.endTime);
  return ms / 1000;
}

export interface ElevatorOrder {
  /** The options the profiles are chosen from. */
  allowed: Itinerary[];
  /** Moved down: shown after the others, never a profile. */
  below: Itinerary[];
}

/**
 * The options in the elevator mode, before the profiles are chosen ("Fastest" is the fastest of
 * those allowed):
 * - Required: an option with a station with stairs only goes. When every option would go, the one
 *   arriving first stays, with its warning (never nothing).
 * - Preferred: such an option moves down, unless it arrives at least 10 min earlier than the best
 *   option without one.
 * - Both: an option with more transfers stays above one with fewer only when it arrives at least
 *   5 min earlier for each transfer more; otherwise it moves down.
 * Unknown stations change nothing. Doesn't matter changes nothing at all.
 */
export function elevatorOrder(options: Itinerary[], mode: ElevatorMode, arriveBy = false): ElevatorOrder {
  if (mode === "any" || options.length === 0) return { allowed: options, below: [] };
  const byTime = (a: Itinerary, b: Itinerary) => laterSec(a, b, arriveBy);
  let allowed = options;
  let below: Itinerary[] = [];
  if (mode === "required") {
    allowed = options.filter((it) => !hasStairs(it));
    if (allowed.filter((it) => !cancelled(it)).length === 0) {
      const best = [...options].filter((it) => !cancelled(it)).sort(byTime)[0] ?? [...options].sort(byTime)[0];
      allowed = [...allowed, best];
    }
  } else {
    const clean = options.filter((it) => !hasStairs(it) && !cancelled(it)).sort(byTime)[0];
    if (clean) {
      below = options.filter((it) => hasStairs(it) && laterSec(clean, it, arriveBy) < STAIRS_WORTH_SEC);
      allowed = options.filter((it) => !below.includes(it));
    }
  }
  // A short hop that should disappear cannot demote the route replacing it for
  // having more transfers. Stairs already excluded above cannot suppress a route.
  const candidates = [...allowed, ...below];
  allowed = withoutShortHops(allowed, arriveBy);
  below = withoutShortHops(below, arriveBy, candidates);
  // Each transfer is another elevator to find: one more must be worth 5 minutes.
  const worth = (it: Itinerary) => laterSec(it, allowed[0], arriveBy) + it.transfers * TRANSFER_WORTH_SEC;
  const needless = allowed.filter(
    (it) => !cancelled(it) && allowed.some((o) => o !== it && !cancelled(o) && o.transfers < it.transfers && worth(o) < worth(it)),
  );
  // Never all of them: the option with the fewest transfers always stays.
  if (needless.length < allowed.length) {
    allowed = allowed.filter((it) => !needless.includes(it));
    below = [...below, ...needless];
  }
  return { allowed, below: below.sort(byTime) };
}

/**
 * The options as the list shows them: the elevator mode first (elevatorOrder, over both searches
 * together), then the three profiles from what is allowed, in their order (lib/profiles.ts), then
 * what was moved down, under "Other options"; a ride all the way without a label last.
 */
export function rankInMode(res: PlanResponse, arriveBy: boolean, mode: ElevatorMode): Itinerary[] {
  const all = [...res.itineraries, ...(res.leastCycling ?? [])];
  const { allowed, below } = elevatorOrder(all, mode, arriveBy);
  const keep = (list: Itinerary[]) => list.filter((it) => allowed.includes(it));
  const fallback = res.bikesUnknown ?? [];
  // Fallback trains still compete with the accessible ride already found: Required
  // must not restore stairs merely because every fallback train has them.
  const fallbackOrder = elevatorOrder([...allowed, ...fallback], mode, arriveBy);
  const fromFallback = (list: Itinerary[]) => list.filter((it) => fallback.includes(it));
  const rank = (trains: Itinerary[]) =>
    rankProfiles(keep(res.itineraries), res.leastCycling ? keep(res.leastCycling) : null, arriveBy, trains).itineraries;
  const ranked = rank(fromFallback(fallbackOrder.allowed));
  // Preferred moves fallback trains down too, rather than dropping them. Let the
  // profiles apply their usual eligibility and time window, sharing the three slots.
  const fallbackBelow = fromFallback(fallbackOrder.below);
  const slots = Math.max(0, TRAINS_UNDER_BIKE - ranked.filter((it) => it.bikesUnknown).length);
  const lower = fallbackBelow.length > 0 && slots > 0
    ? rank(fallbackBelow).filter((it) => it.bikesUnknown).slice(0, slots)
    : [];
  // An option both searches found shows once.
  const moved = [...below.filter((it, i) => below.findIndex((o) => sameOption(o, it)) === i), ...lower].map(
    (it): Itinerary => ({ ...it, later: true }),
  );
  const shown = [...ranked, ...moved];
  // A ride all the way without a label last; one that is Fastest or Most cycling keeps its place (lib/profiles.ts cardOrder).
  const ride = (it: Itinerary) => !it.legs.some((l) => l.mode === "TRANSIT") && !it.profiles?.length;
  return [...shown.filter((it) => !ride(it)), ...shown.filter(ride)];
}

/** The options a new route during a trip is chosen from: those allowed first, in the mode. */
export function rerouteOptions(options: Itinerary[], mode: ElevatorMode): Itinerary[] {
  // Every nonempty input retains an allowed option; Required supplies its own fallback.
  return elevatorOrder(options, mode).allowed;
}

/** "S+U Alexanderplatz (Platform 2)". */
const where = (s: StationCheck) => (s.platform ? `${s.station} (Platform ${s.platform})` : s.station);

export interface ElevatorLine {
  text: string;
  /** A station with stairs only: red in Required, a warning in Preferred; unknown: a quiet note. */
  level: "error" | "warn" | "note";
  /** Stairs only because every elevator there is out of service now (DB FaSta). */
  out?: true;
}

/** "⚠️ Elevator out of service at X (Platform 2)": the elevators there don't work now (DB FaSta). */
export const outOfServiceText = (s: StationCheck) => `⚠️ Elevator out of service at ${where(s)}`;

/**
 * What a route says about its stations in the mode: "⚠️ No elevator at X (Platform 2)" in Required,
 * "⚠️ Stairs at X" in Preferred, "⚠️ Elevator out of service at X" in both when DB says so, and
 * "Elevator unknown at X". Never the escalator: bikes are banned on the S-Bahn's (docs/decisions.md
 * §7). Nothing in Doesn't matter.
 */
export function elevatorLines(it: Itinerary, mode: ElevatorMode): ElevatorLine[] {
  if (mode === "any") return [];
  const level = mode === "required" ? "error" : "warn";
  const lines: ElevatorLine[] = stairs(it).map((s) =>
    s.outOfService
      ? { text: outOfServiceText(s), level, out: true }
      : { text: mode === "required" ? `⚠️ No elevator at ${where(s)}` : `⚠️ Stairs at ${where(s)}`, level },
  );
  const unknown = (it.stations ?? []).filter((s) => s.access === "unknown");
  for (const s of unknown) lines.push({ text: `Elevator unknown at ${where(s)}`, level: "note" });
  return lines;
}

/** The stations with stairs only, for the map's stairs chips; none in Doesn't matter. */
export function stairsStations(it: Itinerary | null | undefined, mode: ElevatorMode): StationCheck[] {
  return it && mode !== "any" ? stairs(it).filter((s) => !s.outOfService) : [];
}

/**
 * The elevators out of service at the route's stations, for the map's crossed-out chips, each once;
 * none in Doesn't matter. A bike leg's own elevator says so itself (Elevator.outOfService), in any mode.
 */
export function elevatorsOut(it: Itinerary | null | undefined, mode: ElevatorMode): ElevatorOut[] {
  if (!it || mode === "any") return [];
  const seen = new Set(it.legs.flatMap((l) => (l.elevator?.outOfService ? [`${l.elevator.lat},${l.elevator.lon}`] : [])));
  return stairs(it).flatMap((s) =>
    (s.outOfService ?? []).filter((e) => {
      const key = `${e.lat},${e.lon}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
}

/** During a trip, waiting for a train or on it, the stations ahead are checked again this often (v0.5.2). */
export const ELEVATOR_CHECK_MS = 5 * 60_000;

/** What a trip's elevator check sends: the legs from the train waited for or ridden on, only what finds their platforms. */
export function stationLegs(legs: Leg[], from: number): StationLeg[] {
  return legs.slice(from).map((l) => ({ mode: l.mode, ...(l.transitMode ? { transitMode: l.transitMode } : {}), from: l.from, to: l.to }));
}

const stationKey = (s: StationCheck) => `${s.kind}:${s.station}:${s.platform ?? ""}`;

/**
 * The stations ahead whose elevators went out of service since the route was found: where the
 * rider gets off or changes trains, every elevator there out now, and not already so in the route
 * (that one was said at Start). The boarding station is where the rider already is.
 */
export function newlyOut(planned: StationCheck[] | undefined, now: StationCheck[]): StationCheck[] {
  const before = new Set((planned ?? []).filter((s) => s.outOfService).map(stationKey));
  return now.filter((s) => s.kind !== "board" && s.outOfService && !before.has(stationKey(s)));
}
