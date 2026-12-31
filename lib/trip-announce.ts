/**
 * What trip mode tells a screen reader, and when (design decisions 2026-12-16, §6).
 *
 * The visible banner changes with every GPS fix (the distance), so it is not a live region. A
 * hidden one says a whole sentence only when the instruction itself changes: a new manoeuvre, a
 * train to take, get off, paused, off the route. Each `Say` has a key that names that event and
 * never the distance, the minutes or the stops left; the same key is never said twice.
 */

export interface Say {
  /** Names the event: route revision, leg, step and phase, or the ride and its moment. */
  key: string;
  text: string;
  /** Already said one of these keys: stay quiet (a far "Continue" after its turn was said). */
  skipIf?: string[];
  /** Said together with this one, so not again on their own ("New route." with the instruction). */
  also?: string[];
  /** A key with this prefix was said before: say `text` of this instead (a moved platform). */
  ifSeenPrefix?: { prefix: string; text: string };
}

export const PAUSED_KEY = "paused";
export const PAUSED_TEXT = "Trip paused.";

export class TripAnnouncer {
  private said = new Set<string>();

  /** Notices already said (D2): kept apart, so a resume doesn't say them again. */
  private notes = new Set<string>();

  /**
   * The sentence to announce now, or null. Paused, only "Trip paused." once; hidden, nothing.
   * `note` (D2): a train's notice, said once per notice, after the instruction when both are new;
   * the caller holds it back while a cancellation or a get-off has the floor.
   */
  next(say: Say | null, o: { paused: boolean; visible: boolean }, note?: { key: string; text: string } | null): string | null {
    if (o.paused) {
      if (this.said.has(PAUSED_KEY)) return null;
      // On resume the current instruction is said once again.
      this.said = new Set([PAUSED_KEY]);
      return o.visible ? PAUSED_TEXT : null;
    }
    this.said.delete(PAUSED_KEY);
    if (!o.visible) return null;
    const main = this.instruction(say);
    if (!note || this.notes.has(note.key)) return main;
    this.notes.add(note.key);
    return main ? `${main} ${note.text}` : note.text;
  }

  private instruction(say: Say | null): string | null {
    if (!say || this.said.has(say.key)) return null;
    if (say.skipIf?.some((key) => this.said.has(key))) {
      this.said.add(say.key);
      return null;
    }
    const seen = say.ifSeenPrefix && [...this.said].some((key) => key.startsWith(say.ifSeenPrefix!.prefix));
    this.said.add(say.key);
    for (const key of say.also ?? []) this.said.add(key);
    return seen ? say.ifSeenPrefix!.text : say.text;
  }
}

/** "Take the S7 towards Potsdam Hbf. Platform 3. Board at the back." Missing parts are left out. */
export function takeTrainText(line: string | undefined, headsign: string | undefined, track: string | null, boardAt: string | null): string {
  return [
    `Take the ${line ?? "train"}${headsign ? ` towards ${headsign}` : ""}.`,
    track && `Platform ${track}.`,
    boardAt && `${boardAt}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** "Get off at Ostkreuz. 3 stops left." The count only when known. */
export function onTrainText(station: string, stopsLeft: number | null): string {
  const left = stopsLeft === null ? "" : ` ${stopsLeft} ${stopsLeft === 1 ? "stop" : "stops"} left.`;
  return `Get off at ${station}.${left}`;
}

/** A sentence from an instruction that may lack its full stop ("Turn right onto Schadowstraße"). */
export const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
