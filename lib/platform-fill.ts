// The platform of a train leg Transitous has none for (most S-Bahn stations), asked of the BVG
// when its route card is opened: never on Find route, never for a compact card. Each train is
// asked about once in two minutes, so closing and opening the card asks nothing new.

import type { Leg } from "./contract";
import { legPlatform, PLATFORM_MODES } from "./platform";
import { checkable, trainKey, type TrainCheck } from "./train-status";

/** How long an answer is kept, whether it had a platform or not. */
export const FILL_TTL_MS = 2 * 60_000;

/** A train leg worth asking about: a train the BVG's board covers, with no boarding platform from Transitous. */
export function needsPlatform(leg: Leg): boolean {
  return checkable(leg) && PLATFORM_MODES.has(leg.transitMode ?? "") && legPlatform(leg) === null;
}

/** The train legs of an opened card to ask about. */
export function legsToFill(legs: Leg[]): Leg[] {
  return legs.filter(needsPlatform);
}

/** One train, wherever it appears: its station, line, departure and direction. */
export function fillKey(leg: Leg): string {
  return `${leg.from.stopId ?? leg.from.name}:${trainKey(leg)}:${leg.headsign ?? ""}`;
}

/**
 * Asks `ask` about a leg once per two minutes: a second call for the same train, while the
 * first is still on its way or after it answered, gets the same answer.
 */
export function platformFiller(ask: (leg: Leg) => Promise<TrainCheck>, now: () => number = Date.now) {
  const answers = new Map<string, { atMs: number; answer: Promise<TrainCheck> }>();
  return (leg: Leg): Promise<TrainCheck> => {
    const key = fillKey(leg);
    const known = answers.get(key);
    if (known && now() - known.atMs < FILL_TTL_MS) return known.answer;
    const answer = ask(leg).catch((): TrainCheck => ({ status: "unknown" }));
    answers.set(key, { atMs: now(), answer });
    return answer;
  };
}
