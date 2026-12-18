// Saved places live only in this browser's localStorage (docs/decisions.md P10).
// Home stands alone, and so do Work, School and Gym once switched on; own places have a
// name and an icon, and can be in a list.

import { isTime, stableJson } from "./stable-json";
import type { Place } from "./contract";

export type SavedSlot = "home" | "work" | "school" | "gym";
/** Fixed places beyond Home, off until switched on in Saved places. Work too: some work in many places, and keep a list for them. */
export type OptionalSlot = Exclude<SavedSlot, "home">;

export interface SavedPlace {
  /** The slot's name ("home", "work", "school", "gym") for fixed places. */
  id: string;
  name: string;
  /** One emoji. Without one, the place uses its list's icon. */
  icon?: string;
  listId?: string;
  place: Place;
  /** When it was last changed here, for sync (v0.6); absent on places saved before. */
  updatedAt?: number;
}

export interface SavedList {
  id: string;
  name: string;
  icon: string;
  /** When it was last changed here, for sync (v0.6); absent on lists made before. */
  updatedAt?: number;
}

export interface SavedPlaces {
  home?: SavedPlace;
  work?: SavedPlace;
  school?: SavedPlace;
  gym?: SavedPlace;
  /** Optional fixed places switched on. One switched off keeps its address, hidden, for when it comes back. */
  shownSlots?: OptionalSlot[];
  /** When the fixed places shown last changed here, for sync (v0.6); absent before. */
  shownUpdatedAt?: number;
  places: SavedPlace[];
  lists: SavedList[];
}

export const NO_SAVED_PLACES: SavedPlaces = { places: [], lists: [] };

export const SLOTS: SavedSlot[] = ["home", "work", "school", "gym"];
/** School covers university too: the places someone rides to week after week, as Apple Maps' School. */
export const OPTIONAL_SLOTS: OptionalSlot[] = ["work", "school", "gym"];
export const SLOT_NAME: Record<SavedSlot, string> = { home: "Home", work: "Work", school: "School", gym: "Gym" };
export const SLOT_ICON: Record<SavedSlot, string> = { home: "🏠", work: "💼", school: "🎓", gym: "🏋️" };

export function isSlot(id: string): id is SavedSlot {
  return (SLOTS as string[]).includes(id);
}

/** The fixed places in use: Home and the optional ones switched on. */
export function activeSlots(saved: SavedPlaces): SavedSlot[] {
  return SLOTS.filter((slot) => !(OPTIONAL_SLOTS as SavedSlot[]).includes(slot) || saved.shownSlots?.includes(slot as OptionalSlot));
}

/** Switch an optional fixed place on or off. Its address, if any, is kept either way. */
export function showSlot(saved: SavedPlaces, slot: OptionalSlot, shown: boolean): SavedPlaces {
  const others = (saved.shownSlots ?? []).filter((s) => s !== slot);
  return { ...saved, shownSlots: shown ? OPTIONAL_SLOTS.filter((s) => s === slot || others.includes(s)) : others };
}
export const DEFAULT_ICON = "⭐";

export const SAVED_PLACES_KEY = "bike-project:saved-places:v3";
// v2 had Work always on; v1 held only { home?: Place, work?: Place }. Each older one stays in
// place as a backup: the newest wins once it exists.
export const V2_STORAGE_KEY = "bike-project:saved-places:v2";
export const V1_STORAGE_KEY = "bike-project:saved-places:v1";

function graphemes(text: string): string[] {
  if (typeof Intl.Segmenter !== "function") return Array.from(text);
  return Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment);
}

function isEmoji(grapheme: string): boolean {
  return /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u.test(grapheme);
}

/** The text if it is exactly one emoji (flags and family emoji count as one), else null. */
export function singleEmoji(text: string): string | null {
  const all = graphemes(text.trim());
  return all.length === 1 && isEmoji(all[0]) ? all[0] : null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

function parsePlace(v: unknown): Place | null {
  if (!isRecord(v) || !nonEmpty(v.id) || !nonEmpty(v.name)) return null;
  const { lat, lon } = v;
  if (typeof lat !== "number" || typeof lon !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    id: v.id, name: v.name, lat, lon,
    kind: v.kind === "address" || v.kind === "stop" ? v.kind : "place",
    ...(typeof v.detail === "string" ? { detail: v.detail } : {}),
    ...(typeof v.address === "string" ? { address: v.address } : {}),
  };
}

function parseEntry(v: unknown, listIds: Set<string>): SavedPlace | null {
  if (!isRecord(v) || !nonEmpty(v.id) || !nonEmpty(v.name)) return null;
  const place = parsePlace(v.place);
  if (!place) return null;
  const icon = typeof v.icon === "string" ? singleEmoji(v.icon) : null;
  const listId = typeof v.listId === "string" && listIds.has(v.listId) ? v.listId : null;
  return { id: v.id, name: v.name, place, ...(icon ? { icon } : {}), ...(listId ? { listId } : {}), ...(isTime(v.updatedAt) ? { updatedAt: v.updatedAt } : {}) };
}

function parseList(v: unknown): SavedList | null {
  if (!isRecord(v) || !nonEmpty(v.id) || !nonEmpty(v.name)) return null;
  return {
    id: v.id,
    name: v.name,
    icon: (typeof v.icon === "string" && singleEmoji(v.icon)) || DEFAULT_ICON,
    ...(isTime(v.updatedAt) ? { updatedAt: v.updatedAt } : {}),
  };
}

/** Anything damaged is dropped one item at a time, so one bad entry doesn't cost the rest. */
export function parseSavedPlaces(v: unknown): SavedPlaces | null {
  if (!isRecord(v)) return null;
  const lists = (Array.isArray(v.lists) ? v.lists : []).map(parseList).filter((l) => l !== null);
  const listIds = new Set(lists.map((l) => l.id));
  const places = (Array.isArray(v.places) ? v.places : []).map((e) => parseEntry(e, listIds)).filter((e) => e !== null);
  const fixed: Partial<Record<SavedSlot, SavedPlace>> = {};
  for (const slot of SLOTS) {
    const entry = parseEntry(v[slot], new Set());
    if (entry) fixed[slot] = entry;
  }
  const shown = Array.isArray(v.shownSlots) ? OPTIONAL_SLOTS.filter((s) => (v.shownSlots as unknown[]).includes(s)) : [];
  return { ...fixed, ...(shown.length > 0 ? { shownSlots: shown } : {}), ...(isTime(v.shownUpdatedAt) ? { shownUpdatedAt: v.shownUpdatedAt } : {}), places, lists };
}

const unstamped = <T extends { updatedAt?: number }>({ updatedAt: _, ...rest }: T) => stableJson(rest);
const shownOf = (saved: SavedPlaces) => [...(saved.shownSlots ?? [])].sort().join();

/**
 * The rider's change, stamped for sync (v0.6): each fixed place, place and list that is new or
 * changed gets the time, and so do the fixed places shown; what is gone is named ("place:<id>",
 * "list:<id>") for sync to pass on. Only for the rider's own changes: what a move, a backup or a
 * sync writes keeps the times it came with.
 */
export function stampPlaces(before: SavedPlaces, next: SavedPlaces, nowMs: number): { saved: SavedPlaces; removed: string[] } {
  const stamp = <T extends { id: string; updatedAt?: number }>(entry: T, old: T | undefined): T =>
    old && unstamped(old) === unstamped(entry) ? entry : { ...entry, updatedAt: nowMs };
  const removed: string[] = [];
  const saved: SavedPlaces = { ...next };
  for (const slot of SLOTS) {
    const entry = next[slot];
    if (entry) saved[slot] = stamp(entry, before[slot]);
    else if (before[slot]) removed.push(`place:${slot}`);
  }
  const placesBefore = new Map(before.places.map((e) => [e.id, e]));
  saved.places = next.places.map((e) => stamp(e, placesBefore.get(e.id)));
  const listsBefore = new Map(before.lists.map((l) => [l.id, l]));
  saved.lists = next.lists.map((l) => stamp(l, listsBefore.get(l.id)));
  const kept = new Set(next.places.map((e) => e.id));
  for (const e of before.places) if (!kept.has(e.id)) removed.push(`place:${e.id}`);
  const keptLists = new Set(next.lists.map((l) => l.id));
  for (const l of before.lists) if (!keptLists.has(l.id)) removed.push(`list:${l.id}`);
  if (shownOf(before) !== shownOf(next)) saved.shownUpdatedAt = nowMs;
  return { saved, removed };
}

/** Work was always on before it could be switched off: it stays on where it has an address, and starts off where it hasn't. */
function keepWorkOn(saved: SavedPlaces): SavedPlaces {
  return saved.work ? showSlot(saved, "work", true) : saved;
}

/** v2 → v3. Null if v2 isn't there or is unreadable. */
export function migrateV2(v: unknown): SavedPlaces | null {
  const parsed = parseSavedPlaces(v);
  return parsed && keepWorkOn(parsed);
}

/** v1 → v3. Null if v1 holds nothing usable. */
export function migrateV1(v: unknown): SavedPlaces | null {
  if (!isRecord(v)) return null;
  const next: SavedPlaces = { places: [], lists: [] };
  for (const slot of ["home", "work"] as const) {
    const place = parsePlace(v[slot]);
    if (place) next[slot] = { id: slot, name: SLOT_NAME[slot], place };
  }
  return next.home || next.work ? keepWorkOn(next) : null;
}

function read(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function loadSavedPlaces(): SavedPlaces {
  const current = parseSavedPlaces(read(SAVED_PLACES_KEY));
  if (current) return current;
  const migrated = migrateV2(read(V2_STORAGE_KEY)) ?? migrateV1(read(V1_STORAGE_KEY));
  if (migrated) {
    storeSavedPlaces(migrated);
    return migrated;
  }
  return NO_SAVED_PLACES;
}

export function storeSavedPlaces(saved: SavedPlaces): void {
  try {
    window.localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(saved));
  } catch {
    // Storage blocked (private mode, quota): the places just won't persist.
  }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Places saved elsewhere (the app's old address) added to these. Nothing here is changed or
 * dropped: a fixed place here stays, and a place already here, by its id or by its name within
 * SAME_PLACE_M, is left as it is. A list of the same id or name is the same list.
 */
export function mergeSavedPlaces(here: SavedPlaces, other: SavedPlaces): { saved: SavedPlaces; added: number; same: number } {
  const lists = [...here.lists];
  const listFor = new Map<string, string>();
  for (const list of other.lists) {
    const found = lists.find((l) => l.id === list.id || sameName(l.name, list.name));
    if (!found) lists.push(list);
    listFor.set(list.id, found?.id ?? list.id);
  }
  const next: SavedPlaces = { ...here, lists, places: [...here.places] };
  let added = 0;
  let same = 0;
  for (const slot of SLOTS) {
    const entry = other[slot];
    if (!entry) continue;
    if (next[slot]) same++;
    else {
      next[slot] = entry;
      added++;
    }
  }
  const shown = OPTIONAL_SLOTS.filter((s) => here.shownSlots?.includes(s) || other.shownSlots?.includes(s));
  if (shown.length > 0) next.shownSlots = shown;
  const known = () => [...SLOTS.map((slot) => next[slot]).filter((e) => e !== undefined), ...next.places];
  for (const entry of other.places) {
    if (known().some((e) => e.id === entry.id || (sameName(e.name, entry.name) && metresApart(e.place, entry.place) <= SAME_PLACE_M))) {
      same++;
      continue;
    }
    const { listId, ...rest } = entry;
    const list = listId && listFor.get(listId);
    next.places.push(list ? { ...rest, listId: list } : rest);
    added++;
  }
  return { saved: parseSavedPlaces(next) ?? here, added, same };
}

/** Home and the other fixed places switched on, then own places, list by list; places in no list come last. */
export function allSaved(saved: SavedPlaces): SavedPlace[] {
  const rank = (e: SavedPlace) => {
    const i = saved.lists.findIndex((l) => l.id === e.listId);
    return i === -1 ? saved.lists.length : i;
  };
  const own = [...saved.places].sort((a, b) => rank(a) - rank(b));
  return [...activeSlots(saved).map((slot) => saved[slot]), ...own].filter((e) => e !== undefined);
}

export function iconOf(entry: Pick<SavedPlace, "id" | "icon" | "listId">, saved: SavedPlaces): string {
  if (entry.icon) return entry.icon;
  if (isSlot(entry.id)) return SLOT_ICON[entry.id];
  return saved.lists.find((l) => l.id === entry.listId)?.icon ?? DEFAULT_ICON;
}

/** The place to route to, called by its saved name. */
export function asPlace(entry: SavedPlace): Place {
  return { ...entry.place, name: entry.name };
}

export function findByPlace(saved: SavedPlaces, placeId: string | undefined): SavedPlace | undefined {
  return allSaved(saved).find((e) => e.place.id === placeId);
}

export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** A new address for a fixed place; a chosen icon stays. */
export function setSlot(saved: SavedPlaces, slot: SavedSlot, place: Place): SavedPlaces {
  return { ...saved, [slot]: { ...saved[slot], id: slot, name: SLOT_NAME[slot], place } };
}

export function putPlace(saved: SavedPlaces, entry: SavedPlace): SavedPlaces {
  if (isSlot(entry.id)) return { ...saved, [entry.id]: { ...entry, name: SLOT_NAME[entry.id] } };
  const exists = saved.places.some((e) => e.id === entry.id);
  return { ...saved, places: exists ? saved.places.map((e) => (e.id === entry.id ? entry : e)) : [...saved.places, entry] };
}

export function removePlace(saved: SavedPlaces, id: string): SavedPlaces {
  if (isSlot(id)) {
    const next = { ...saved };
    delete next[id];
    return next;
  }
  return { ...saved, places: saved.places.filter((e) => e.id !== id) };
}

/** A list's icon is for the whole list: changing it clears the icons its places had of their own. */
export function putList(saved: SavedPlaces, list: SavedList): SavedPlaces {
  const old = saved.lists.find((l) => l.id === list.id);
  return {
    ...saved,
    lists: old ? saved.lists.map((l) => (l.id === list.id ? list : l)) : [...saved.lists, list],
    places:
      old && old.icon !== list.icon
        ? saved.places.map((e) => {
            if (e.listId !== list.id) return e;
            const { icon: _, ...rest } = e;
            return rest;
          })
        : saved.places,
  };
}

/** The places stay, out of the list, and keep the icon they were showing. */
export function removeList(saved: SavedPlaces, id: string): SavedPlaces {
  const icon = saved.lists.find((l) => l.id === id)?.icon;
  return {
    ...saved,
    lists: saved.lists.filter((l) => l.id !== id),
    places: saved.places.map((e) => {
      if (e.listId !== id) return e;
      const { listId: _, ...rest } = e;
      return { ...rest, icon: e.icon ?? icon };
    }),
  };
}

/** An imported place this close to one already in the list is the same place. */
const SAME_PLACE_M = 30;
/** The longest note that still reads as a short name ("Anna", "Office 2"). */
const NOTE_AS_NAME_MAX = 40;

function metresApart(a: Place, b: Place): number {
  const kx = Math.cos((a.lat * Math.PI) / 180) * 111_320;
  return Math.hypot((a.lon - b.lon) * kx, (a.lat - b.lat) * 110_540);
}

const addressKey = (p: Place) => [p.name, p.detail].filter(Boolean).join(", ").toLowerCase().replace(/\s+/g, " ");
const sameAddress = (a: Place, b: Place) => addressKey(a) === addressKey(b);

/** A place from an imported list. A short one-line note becomes its name, as the list's owner called it. */
export function importedEntry(
  imported: { title: string; address: string; lat: number; lon: number; note?: string },
  listId: string,
): SavedPlace {
  const note = imported.note?.trim();
  const name = note && !note.includes("\n") && note.length <= NOTE_AS_NAME_MAX ? note : imported.title.slice(0, NOTE_AS_NAME_MAX);
  // The address field shows "name, detail": the title, then the rest of the address.
  const rest = imported.address.startsWith(`${imported.title}, `) ? imported.address.slice(imported.title.length + 2) : imported.address;
  const detail = rest === imported.title ? undefined : rest;
  const id = newId();
  return {
    id,
    name,
    listId,
    place: { id: `import-${id}`, kind: "place", name: imported.title, ...(detail ? { detail } : {}), lat: imported.lat, lon: imported.lon },
  };
}

/**
 * Adds imported places to a list, skipping those already in it (same address, or within
 * 30 m). Places of the import aren't compared with each other: two flats in one building
 * are two places. All or nothing: the caller stores the result once.
 */
export function addToList(saved: SavedPlaces, listId: string, entries: SavedPlace[]): { saved: SavedPlaces; added: number; skipped: number } {
  const inList = saved.places.filter((e) => e.listId === listId).map((e) => e.place);
  const kept = entries
    .filter((entry) => !inList.some((p) => sameAddress(p, entry.place) || metresApart(p, entry.place) < SAME_PLACE_M))
    .map((entry) => ({ ...entry, listId }));
  return { saved: { ...saved, places: [...saved.places, ...kept] }, added: kept.length, skipped: entries.length - kept.length };
}

/** The saved place within `withinM` of a point, the nearest first: what to call a spot the rider was at. */
export function nearestSaved(saved: SavedPlaces, lat: number, lon: number, withinM: number): SavedPlace | undefined {
  const here = { lat, lon } as Place;
  let best: { entry: SavedPlace; m: number } | undefined;
  for (const entry of allSaved(saved)) {
    const m = metresApart(here, entry.place);
    if (m <= withinM && (!best || m < best.m)) best = { entry, m };
  }
  return best?.entry;
}
