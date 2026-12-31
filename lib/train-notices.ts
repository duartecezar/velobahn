// The BVG's notices about the rider's train (v0.7.0): the "warning" remarks its departure board
// gives for our departure, asked by the checks the trip already makes (lib/train-status.ts), never
// by a call of their own. Hints ("Bicycle conveyance" on nearly every train) and status remarks
// are left out: they come with nearly every departure and say little. The "Train replacement bus"
// hint is read apart (v0.7.1, lib/train-status.ts), as a banner of its own in the same place.
// The operator's text is shown as written, never spoken: in English, it can still hold German.
import type { Leg } from "./contract";
import { shortStationName } from "./format";
import type { TrainCheck } from "./train-status";

/** One notice for our train at our stop. */
export interface TrainNotice {
  /** The BVG's id, when it has one. */
  id?: string;
  /** The short form, e.g. "No Stop: S Westend"; the start of the text when there is none. */
  summary: string;
  /** The whole text, cut to NOTICE_MAX_CHARS. */
  text: string;
  /** When the BVG last changed it, ISO 8601. */
  modified?: string;
}

/** A train's notices, for the trip banner. */
export interface TrainNotices {
  leg: Leg;
  notices: TrainNotice[];
  /** A bus replaces the train (v0.7.1, lib/train-status.ts): the banner says that instead. */
  replacementBus?: true;
}

/** What a check gives the trip banner: the train's notices, or the bus that replaces it; else null. */
export function noticesOfCheck(leg: Leg, check: TrainCheck): TrainNotices | null {
  if (check.replacementBus) return { leg, notices: [], replacementBus: true };
  return check.notices && check.notices.length > 0 ? { leg, notices: check.notices } : null;
}

/** A remark on a BVG departure (v6.bvg.transport.rest, remarks=true), the parts read here. */
export interface BvgRemark {
  id?: string | null;
  type?: string | null;
  summary?: string | null;
  text?: string | null;
  products?: Record<string, boolean> | null;
  validFrom?: string | null;
  validUntil?: string | null;
  modified?: string | null;
}

/** At most this many notices per train, each cut to this length, as Transitous' alerts on a card. */
export const MAX_NOTICES = 2;
export const NOTICE_MAX_CHARS = 280;

const ENTITIES: Record<string, string> = { amp: "&", nbsp: " ", quot: '"', apos: "'", lt: "<", gt: ">", "#39": "'" };

/** The text without HTML, entities read, on one line, cut to NOTICE_MAX_CHARS. */
export function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  const text = value
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|nbsp|quot|apos|lt|gt|#39);/g, (_, name: string) => ENTITIES[name])
    .replace(/\s+/g, " ")
    .trim();
  return text.length > NOTICE_MAX_CHARS ? `${text.slice(0, NOTICE_MAX_CHARS - 1)}…` : text;
}

const timeOf = (value: string | null | undefined) => (value ? Date.parse(value) : NaN);
const sameWords = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The notices for our departure: warnings only, for our kind of train, in force at its planned
 * departure; one per id, then one per summary (the BVG may post the same notice twice), the most
 * recently changed kept; at most MAX_NOTICES, the most recently changed first.
 */
export function noticesOf(remarks: unknown, product: string, plannedMs: number): TrainNotice[] {
  if (!Array.isArray(remarks)) return [];
  const found: (TrainNotice & { changedMs: number })[] = [];
  for (const r of remarks as BvgRemark[]) {
    if (r?.type !== "warning" || r.products?.[product] !== true) continue;
    const from = timeOf(r.validFrom);
    const until = timeOf(r.validUntil);
    if ((Number.isFinite(from) && plannedMs < from) || (Number.isFinite(until) && plannedMs > until)) continue;
    const text = cleanText(r.text);
    const summary = cleanText(r.summary) || text;
    if (!summary) continue;
    const changedMs = timeOf(r.modified);
    found.push({
      ...(typeof r.id === "string" && r.id ? { id: r.id } : {}),
      summary,
      text: text || summary,
      ...(Number.isFinite(changedMs) ? { modified: new Date(changedMs).toISOString() } : {}),
      changedMs: Number.isFinite(changedMs) ? changedMs : -Infinity,
    });
  }
  found.sort((a, b) => b.changedMs - a.changedMs);
  const ids = new Set<string>();
  const summaries = new Set<string>();
  const kept: TrainNotice[] = [];
  for (const { changedMs: _changed, ...notice } of found) {
    const words = sameWords(notice.summary);
    if ((notice.id && ids.has(notice.id)) || summaries.has(words)) continue;
    if (notice.id) ids.add(notice.id);
    summaries.add(words);
    kept.push(notice);
    if (kept.length === MAX_NOTICES) break;
  }
  return kept;
}

/** Notices as our server sends them, checked again on the phone: anything else is dropped. */
export function readNotices(value: unknown): TrainNotice[] {
  if (!Array.isArray(value)) return [];
  const short = (v: unknown, max: number) => (typeof v === "string" && v.length > 0 && v.length <= max ? v : undefined);
  return value.slice(0, MAX_NOTICES).flatMap((n): TrainNotice[] => {
    const summary = short(n?.summary, NOTICE_MAX_CHARS);
    if (!summary) return [];
    const text = short(n?.text, NOTICE_MAX_CHARS) ?? summary;
    const id = short(n?.id, 40);
    const modified = short(n?.modified, 40);
    return [{ ...(id ? { id } : {}), summary, text, ...(modified && Number.isFinite(Date.parse(modified)) ? { modified } : {}) }];
  });
}

/** "Notice for the S41 at S Westend": the banner's title. */
export function noticeTitle(leg: Leg): string {
  return `Notice for the ${leg.lineName ?? "train"} at ${shortStationName(leg.from.name)}`;
}

/** What the phone says, never the operator's own words: "Notice for the S41. Details on the screen." */
export function noticeSpoken(leg: Leg): string {
  return `Notice for the ${leg.lineName ?? "train"}. Details on the screen.`;
}

/** "Replacement bus instead of the S42.": the banner's title, and what the phone says. */
export function replacementTitle(leg: Leg): string {
  return `Replacement bus instead of the ${leg.lineName ?? "train"}.`;
}

/** Under the title: the replacement bus may not take bikes (on 9 Jan 2027, Transitous said it doesn't). */
export const REPLACEMENT_BIKES = "Bikes may not be allowed.";

/** "Replacement bus instead of the S42. Bikes may not be allowed.": the whole notice, as on a route card. */
export function replacementText(leg: Leg): string {
  return `${replacementTitle(leg)} ${REPLACEMENT_BIKES}`;
}

/** What the phone says for the banner: never the operator's words. */
export function bannerSpoken(banner: TrainNotices): string {
  return banner.replacementBus ? replacementTitle(banner.leg) : noticeSpoken(banner.leg);
}

const dayMonth = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", day: "numeric", month: "short" });

/** "Updated 1 Dec", in Berlin; null without a date. */
export function updatedText(notice: TrainNotice): string | null {
  const ms = timeOf(notice.modified);
  return Number.isFinite(ms) ? `Updated ${dayMonth.format(ms)}` : null;
}

/** A train's notices as one key: the same notices (or bus) for the same train are shown once. */
export function noticesKey(trainKeyOf: string, notices: TrainNotice[], replacementBus?: boolean): string {
  return `${trainKeyOf}|${replacementBus ? "bus" : notices.map((n) => n.id ?? sameWords(n.summary)).join(",")}`;
}

/** The leg's notices, Transitous' alerts first, then the BVG's texts not already among them. */
export function legNotices(alerts: string[] | undefined, notices: TrainNotice[] | undefined): string[] {
  const all = [...(alerts ?? []), ...(notices ?? []).map((n) => n.text)];
  const seen = new Set<string>();
  return all.filter((text) => {
    const key = sameWords(text);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
