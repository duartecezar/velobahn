// Staying on the same train to a later stop (owner, 2026-12-04: "get off at S Baumschulenweg and
// ride 13 min", when staying on to S Schöneweide meant about 5). Transitous answers by arrival, and
// keeps the earlier stop when the later one arrives about as early. The same train going further,
// and a ride from that stop, are often already in our answers (the Least cycling search stays on to
// change to a tram there; another train stops there and rides on): this puts them together, with no
// call more. No network here.

import type { Itinerary, Leg } from "./contract";
import { sameOption } from "./profiles";

/** Staying on replaces the option when it arrives at most this much later... */
export const LATER_STOP_LATER_SEC = 60;
/** ...and is added after it, as its own option, when it arrives at most this much later... */
export const LATER_STOP_ADDED_SEC = 5 * 60;
/** ...riding at least this much less, and (when added) at least as much less as it arrives later. */
export const LATER_STOP_SAVES_SEC = 2 * 60;

const isTrain = (l: Leg) => l.mode === "TRANSIT";
const lastTrainIndex = (it: Itinerary) => it.legs.findLastIndex(isTrain);
const riding = (legs: Leg[]) => legs.filter((l) => l.mode === "BIKE").reduce((sum, l) => sum + l.durationSec, 0);
const ms = (iso: string) => Date.parse(iso);
const shifted = (iso: string, byMs: number) => new Date(ms(iso) + byMs).toISOString();

/** The same vehicle: the same line, leaving the same stop at the same time. */
const sameTrain = (a: Leg, b: Leg) => a.lineName === b.lineName && a.startTime === b.startTime && a.from.name === b.from.name;

/** The legs after an option's last train, moved to start when `train` arrives. */
function tailFrom(it: Itinerary, train: Leg): Leg[] {
  const at = lastTrainIndex(it);
  const by = ms(train.endTime) - ms(it.legs[at].endTime);
  return it.legs.slice(at + 1).map((l) => ({ ...l, startTime: shifted(l.startTime, by), endTime: shifted(l.endTime, by) }));
}

/**
 * The option staying on its last train to a later stop, when `pool` has that train going on and a
 * ride from there, worth it as LATER_STOP_* say: the one riding least, then arriving first. Null if none.
 */
function laterStop(it: Itinerary, pool: Itinerary[], deadlineMs: number): { option: Itinerary; laterSec: number } | null {
  const at = lastTrainIndex(it);
  if (at === -1) return null;
  const train = it.legs[at];
  const tail = it.legs.slice(at + 1);
  const candidates = pool.flatMap((donor) =>
    donor.legs
      .filter(
        (l) =>
          isTrain(l) &&
          !l.cancelled &&
          sameTrain(l, train) &&
          l.to.name !== train.to.name &&
          ms(l.endTime) > ms(train.endTime) &&
          (l.stops ?? []).some((s) => s.name === train.to.name),
      )
      .flatMap((further) =>
        // A ride from that stop: an option whose last train gets off there, and nothing but riding after.
        pool
          .filter((o) => {
            const last = lastTrainIndex(o);
            return last !== -1 && last < o.legs.length - 1 && o.legs[last].to.name === further.to.name;
          })
          .map((o) => {
            const after = tailFrom(o, further);
            return { further, after, laterSec: (ms(after.at(-1)!.endTime) - ms(it.endTime)) / 1000, savesSec: riding(tail) - riding(after) };
          }),
      ),
  );
  const best = candidates
    .filter((c) => ms(c.after.at(-1)!.endTime) <= deadlineMs && c.laterSec <= LATER_STOP_ADDED_SEC && c.savesSec >= LATER_STOP_SAVES_SEC && c.savesSec >= c.laterSec)
    .sort((a, b) => riding(a.after) - riding(b.after) || a.laterSec - b.laterSec)[0];
  if (!best) return null;
  const legs = [...it.legs.slice(0, at), best.further, ...best.after];
  const endTime = legs.at(-1)!.endTime;
  return { option: { ...it, legs, endTime, durationSec: Math.round((ms(endTime) - ms(it.startTime)) / 1000) }, laterSec: best.laterSec };
}

/**
 * The options with their last train staying on to a later stop, when that train going on and a ride
 * from the later stop are both in `pool` (every option found) and it rides at least 2 min less: in
 * place of the option when it arrives at most 1 min later, else right after it when it arrives at
 * most 5 min later and rides at least as much less. Only the last train: changes stay as they were.
 * Never a second copy of an option already in `options`: replaced, the earlier stop simply goes.
 */
export function withLaterStops(options: Itinerary[], pool: Itinerary[], deadlineMs = Infinity): Itinerary[] {
  return options.flatMap((it) => {
    const later = laterStop(it, pool, deadlineMs);
    if (!later) return [it];
    // Only this list: a copy in the other search's list is folded when ranked, keeping this one.
    const known = options.some((o) => !o.legs.some((l) => l.cancelled) && sameOption(o, later.option));
    if (later.laterSec <= LATER_STOP_LATER_SEC) return known ? [] : [later.option];
    return known ? [it] : [it, later.option];
  });
}
