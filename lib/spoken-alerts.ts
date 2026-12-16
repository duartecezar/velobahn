// Spoken get-off alerts on a train (v0.5.3): "Get off at the next station, Ostkreuz." once the train
// has left the stop before it, and "Get off now, Ostkreuz." on arriving, each at most once per train
// leg, a change of trains included. They follow the trip banner's own moments (lib/trip.ts,
// tripMoment): the next station when the banner turns to "Get off at the next stop" (or, with no stop
// in between, as soon as the train leaves), now when it turns to "Get off here". Said only while the
// moment is current: never while paused, never from a hidden page later on, never a minute late.
// No browser here (lib/speech.ts speaks).

import type { Leg } from "./contract";
import { shortStationName } from "./format";
import type { Moment } from "./trip";

/** A phrase still goes out this long after its moment came; later, the moment has passed. */
export const SPEAK_WITHIN_MS = 60_000;

export type PhraseKind = "next" | "now";

export interface Phrase {
  kind: PhraseKind;
  text: string;
}

/** The station as said: short, and without "S+U", which a voice reads as "S plus U". */
export const spokenStationName = (station: string) => shortStationName(station).replace(/^(S\+U|S|U)\s+/, "");
export const nextStationText = (station: string) => `Get off at the next station, ${spokenStationName(station)}.`;
export const getOffNowText = (station: string) => `Get off now, ${spokenStationName(station)}.`;

/** What the moment asks to be said about the train being ridden; null for any other moment. */
export function phraseOf(moment: Moment): Phrase | null {
  if (moment.kind === "get-off") {
    const station = moment.leg.to.name;
    return moment.here ? { kind: "now", text: getOffNowText(station) } : { kind: "next", text: nextStationText(station) };
  }
  // No stop in between (the server leaves an empty stop list out): the next station is the one,
  // once a firm fix has the train out of the boarding station (owner, 2026-12-16).
  if (moment.kind === "on-train" && moment.located && (moment.leg.stops ?? []).length === 0) {
    return { kind: "next", text: nextStationText(moment.leg.to.name) };
  }
  return null;
}

/** When each phrase of one ride first became due, and whether it has been said (or let go). */
interface RideState {
  seen: Partial<Record<PhraseKind, number>>;
  done: Partial<Record<PhraseKind, true>>;
}

/**
 * The phrases of a trip, per ride: a train leg, and again after a miss (the next train is another
 * ride). `ride` names it: the leg and the time it was last missed.
 */
export class SpokenAlerts {
  private rides = new Map<string, RideState>();

  /**
   * What to say now, if anything. `visible`: the page is seen (a hidden page waits, and once the
   * minute is over, the phrase is let go). Paused, nothing is said or counted.
   */
  next(ride: string, phrase: Phrase | null, nowMs: number, o: { paused: boolean; visible: boolean }): string | null {
    if (!phrase || o.paused) return null;
    let state = this.rides.get(ride);
    if (!state) this.rides.set(ride, (state = { seen: {}, done: {} }));
    if (state.done[phrase.kind]) return null;
    const seen = (state.seen[phrase.kind] ??= nowMs);
    if (nowMs - seen > SPEAK_WITHIN_MS) {
      state.done[phrase.kind] = true;
      return null;
    }
    if (!o.visible) return null;
    state.done[phrase.kind] = true;
    // Arriving: the next station is no longer news.
    if (phrase.kind === "now") state.done.next = true;
    return phrase.text;
  }

  /** A phrase cut off before its end (the page hidden): due again on return, within its same minute. */
  again(ride: string, kind: PhraseKind): void {
    const state = this.rides.get(ride);
    if (state) delete state.done[kind];
  }
}

/** The ride a train leg is: the leg, and the last miss of it (the next train after a miss is another ride). */
export const rideKey = (trainKey: string, missedAtMs: number | undefined) => `${trainKey}#${missedAtMs ?? 0}`;

/** The train leg a moment is about, for its ride. */
export const momentTrain = (moment: Moment): Leg | null => (moment.kind === "on-train" || moment.kind === "get-off" ? moment.leg : null);
