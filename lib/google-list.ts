// Reading a shared Google Maps list (docs/decisions.md P10 still holds: the server only passes it
// through). Google has no API for lists; the Maps web app reads them from an endpoint of its own,
// /maps/preview/entitylist/getlist, which answers with plain JSON. Its format is undocumented, so
// everything here is read defensively: a place that doesn't look right is left out, and a list
// that doesn't look right at all is an error, never half a list.

export interface ImportedPlace {
  /** The place's name in Google Maps; for an address, usually its street and number. */
  title: string;
  /** The full address, e.g. "Teststraße 1, 10115 Berlin, Germany". */
  address: string;
  lat: number;
  lon: number;
  /** What the list's owner wrote about the place, if anything. */
  note?: string;
}

export interface ImportedList {
  name: string;
  /** The list's own emoji in Google Maps, if it has one. */
  emoji?: string;
  places: ImportedPlace[];
  /** Places left out because they had no name or no position. */
  unreadable: number;
}

/** The answer doesn't have the shape this reader knows: Google has probably changed it. */
export class ListFormatError extends Error {}

/** What a pasted link points at: a short link to open first, or a list id already. */
export type ListLink = { short: string } | { id: string };

const LIST_ID = /^[A-Za-z0-9_-]{10,100}$/;

/** A list id from a Google Maps URL: /maps/placelists/list/<id>, or "!2s<id>" in a /maps/@/data= URL. */
export function listIdFromUrl(url: URL): string | null {
  if (!isGoogleMaps(url)) return null;
  const fromPath = url.pathname.match(/^\/maps\/placelists\/list\/([^/?#]+)/)?.[1];
  let path: string;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  const fromData = path.match(/!11m\d+!2s([A-Za-z0-9_-]+)/)?.[1];
  const id = fromPath ?? fromData;
  return id && LIST_ID.test(id) ? id : null;
}

function isGoogleMaps(url: URL): boolean {
  return url.protocol === "https:" && (url.hostname === "www.google.com" || url.hostname === "google.com") && url.pathname.startsWith("/maps");
}

/** What the user is asked for when the pasted text has no list link in it. */
export const NO_LIST_LINK = "Paste the link from Share in Google Maps.";

// A Google Maps link anywhere in a text, with or without its scheme. Google's Share pastes the
// list's name and owner before it ("Bars · Anna https://maps.app.goo.gl/…").
const MAPS_LINK = /(?:https?:\/\/)?(?:maps\.app\.goo\.gl|(?:www\.)?google\.com\/maps)[^\s<>"']*/gi;

/**
 * The list link in what was pasted, which may have words around it: the first Google Maps
 * link that leads to a list. Only those are accepted, so our server can't be used to fetch
 * anything else; the link is rebuilt as https from its own parts.
 */
export function parseListLink(text: string): ListLink | null {
  for (const [match] of text.matchAll(MAPS_LINK)) {
    // A full stop or bracket closing the sentence isn't part of the link.
    const found = match.replace(/[.,;:!?)\]]+$/, "").replace(/^(?:https?:\/\/)?/i, "https://");
    let url: URL;
    try {
      url = new URL(found);
    } catch {
      continue;
    }
    if (url.hostname === "maps.app.goo.gl" && /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) {
      // Only the code: whatever else was in the link stays out of our request.
      return { short: `https://maps.app.goo.gl${url.pathname.replace(/\/$/, "")}` };
    }
    const id = listIdFromUrl(url);
    if (id) return { id };
  }
  return null;
}

/** The link itself, rebuilt from what was read out of the pasted text. */
export function listLinkUrl(link: ListLink): string {
  return "short" in link ? link.short : `https://www.google.com/maps/placelists/list/${link.id}`;
}

/** The address that answers with the list's contents. The id is checked, so nothing else gets into the request. */
export function listDataUrl(id: string): string {
  if (!LIST_ID.test(id)) throw new Error("Invalid list id");
  return `https://www.google.com/maps/preview/entitylist/getlist?authuser=0&hl=en&gl=de&pb=!1m4!1s${id}!2e1!3m1!1e1!2e2!3e2!4i500!16b1`;
}

const at = (v: unknown, ...path: number[]): unknown =>
  path.reduce<unknown>((node, i) => (Array.isArray(node) ? node[i] : undefined), v);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
const coordinate = (v: unknown, max: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max ? v : undefined;

function readPlace(item: unknown): ImportedPlace | null {
  const title = text(at(item, 2));
  const address = text(at(item, 1, 4)) ?? text(at(item, 1, 2));
  const lat = coordinate(at(item, 1, 5, 2), 90);
  const lon = coordinate(at(item, 1, 5, 3), 180);
  if (lat === undefined || lon === undefined || (!title && !address)) return null;
  const note = text(at(item, 3));
  return { title: title ?? address!, address: address ?? title!, lat, lon, ...(note ? { note } : {}) };
}

function firstEmoji(v: unknown): string | undefined {
  const s = text(v);
  if (!s) return undefined;
  // One emoji, as list icons are (flags and joined emoji count as one).
  const first =
    typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)[Symbol.iterator]().next().value?.segment : Array.from(s)[0];
  return first && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(first) ? first : undefined;
}

/** The list in Google's answer, which starts with ")]}'" on a line of its own. */
export function parseGoogleList(body: string): ImportedList {
  let data: unknown;
  try {
    data = JSON.parse(body.replace(/^\)\]\}'[^\n]*\n/, ""));
  } catch {
    throw new ListFormatError("Not JSON");
  }
  const list = at(data, 0);
  const items = at(list, 8);
  if (!Array.isArray(list) || !Array.isArray(items)) throw new ListFormatError("No list of places");
  const places = items.map(readPlace).filter((p) => p !== null);
  // Places there, none of them readable: the format has changed, not the list.
  if (items.length > 0 && places.length === 0) throw new ListFormatError("No readable place");
  const emoji = firstEmoji(at(list, 17));
  return {
    name: text(at(list, 4)) ?? "Imported list",
    ...(emoji ? { emoji } : {}),
    places,
    unreadable: items.length - places.length,
  };
}
