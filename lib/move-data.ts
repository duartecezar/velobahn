// Moving to velobahn.app (v0.5.8). Each address has its own localStorage, so a rider who used the
// old one finds the new one empty. The old address puts what this phone keeps into one code, for
// the clipboard; the new one reads it, says what is in it, and adds it to what is there. The code
// goes by the clipboard only: never in a URL, never to a server. Keys and stored shapes are the
// app's own, written as the app writes them.

import { DEVICE_PREFS, PREF_DEFAULTS } from "./device-prefs";
import { HISTORY_KEY, mergeHistory, parseHistory, storeHistory, type TripRecord } from "./history";
import { PROFILES } from "./profiles";
import { mergeSavedPlaces, migrateV1, migrateV2, NO_SAVED_PLACES, parseSavedPlaces, SAVED_PLACES_KEY, V1_STORAGE_KEY, V2_STORAGE_KEY, type SavedPlaces } from "./saved-places";
import { DEFAULT_SETTINGS, parseSettings, SETTINGS_KEY, type Settings } from "./settings";

export const OLD_HOST = "bike-project-lovat.vercel.app";
export const NEW_URL = "https://velobahn.app";

/** Which side of the move this address is: the old one copies, the new one pastes; elsewhere neither. */
export function moveSide(hostname: string): "old" | "new" | null {
  if (hostname === OLD_HOST) return "old";
  if (hostname === "velobahn.app" || hostname === "www.velobahn.app") return "new";
  return null;
}

/** This page's side of the move. */
export const hereSide = () => moveSide(globalThis.location?.hostname ?? "");

/** The format inside the code, so a later one can be told apart. */
export const CODE_VERSION = 1;
/** Then "z:" for deflate, or "j:" where the browser can't compress, then base64. */
const PREFIX = "velobahn:";

/** What a code carries: each of the app's own keys that this phone has. */
export interface Moved {
  settings?: Settings;
  places?: SavedPlaces;
  history?: TripRecord[];
  /** The small choices (lib/device-prefs.ts), by key. */
  prefs: Record<string, string>;
}

type Get = Pick<Storage, "getItem">;

function readJson(storage: Get, key: string): unknown {
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A small choice's value, or null if it isn't one the app writes. */
function validPref(key: string, value: unknown): string | null {
  const allowed = key === DEVICE_PREFS.firstProfile ? PROFILES.map((p) => p.id) : key === DEVICE_PREFS.rideMode ? ["bike", "any"] : ["1", "0"];
  return typeof value === "string" && allowed.includes(value) ? value : null;
}

/**
 * Everything this phone keeps for the app here, read as the app reads it. Not the trip under way,
 * which belongs to this address's screen, nor the weather, which is only kept to save a call.
 */
export function collect(storage: Get): Moved {
  const moved: Moved = { prefs: {} };
  const settings = readJson(storage, SETTINGS_KEY);
  if (isRecord(settings)) moved.settings = parseSettings(settings);
  const places =
    parseSavedPlaces(readJson(storage, SAVED_PLACES_KEY)) ?? migrateV2(readJson(storage, V2_STORAGE_KEY)) ?? migrateV1(readJson(storage, V1_STORAGE_KEY));
  if (places && countPlaces(places) + places.lists.length > 0) moved.places = places;
  const history = parseHistory(readJson(storage, HISTORY_KEY));
  if (history.length > 0) moved.history = history;
  for (const key of Object.values(DEVICE_PREFS)) {
    let value: string | null = null;
    try {
      value = validPref(key, storage.getItem(key));
    } catch {
      // Storage blocked: nothing to carry.
    }
    if (value) moved.prefs[key] = value;
  }
  return moved;
}

export const countPlaces = (saved: SavedPlaces) => (["home", "work", "school", "gym"] as const).filter((slot) => saved[slot]).length + saved.places.length;

export function isEmpty(moved: Moved): boolean {
  return !moved.settings && !moved.places && !moved.history && Object.keys(moved.prefs).length === 0;
}

/** As the code (and a backup file, lib/backup.ts) holds it: the version, then the stored keys and their values. */
export function toPayload(moved: Moved): { v: number; keys: Record<string, unknown> } {
  const keys: Record<string, unknown> = { ...moved.prefs };
  if (moved.settings) keys[SETTINGS_KEY] = moved.settings;
  if (moved.places) keys[SAVED_PLACES_KEY] = moved.places;
  if (moved.history) keys[HISTORY_KEY] = moved.history;
  return { v: CODE_VERSION, keys };
}

/** Bytes through a (de)compression stream. */
export async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream)).arrayBuffer());
}

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Throws on text that isn't base64. */
export function fromBase64(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** One line of text for the clipboard: compact JSON, deflated where the browser can, in base64. */
export async function encode(moved: Moved): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(toPayload(moved)));
  if (typeof CompressionStream === "function") return `${PREFIX}z:${toBase64(await through(json, new CompressionStream("deflate-raw")))}`;
  return `${PREFIX}j:${toBase64(json)}`;
}

/** Why a code can't be read: blank, not one of ours (or damaged), from a later version, or holding nothing. */
export type CodeError = "empty" | "not-a-code" | "newer" | "nothing";

/** The code read back, then checked as a backup file is (fromPayload). */
export async function decode(code: string): Promise<{ ok: true; moved: Moved } | { ok: false; error: CodeError }> {
  const text = code.replace(/\s+/g, "");
  if (text === "") return { ok: false, error: "empty" };
  const kind = text.slice(PREFIX.length, PREFIX.length + 2);
  if (!text.startsWith(PREFIX) || (kind !== "z:" && kind !== "j:")) return { ok: false, error: "not-a-code" };
  let payload: unknown;
  try {
    const bytes = fromBase64(text.slice(PREFIX.length + 2));
    const json = kind === "z:" ? await through(bytes, new DecompressionStream("deflate-raw")) : bytes;
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json));
  } catch {
    return { ok: false, error: "not-a-code" };
  }
  return fromPayload(payload);
}

/**
 * What a code or a backup file holds, once read as JSON, checked as the app checks its own
 * storage. A key that isn't what the app writes makes the whole of it wrong, and nothing of it is
 * used; a damaged trip or place inside is dropped, as on loading.
 */
export function fromPayload(payload: unknown): { ok: true; moved: Moved } | { ok: false; error: Exclude<CodeError, "empty"> } {
  if (!isRecord(payload) || typeof payload.v !== "number" || !isRecord(payload.keys)) return { ok: false, error: "not-a-code" };
  if (payload.v > CODE_VERSION) return { ok: false, error: "newer" };
  if (payload.v !== CODE_VERSION) return { ok: false, error: "not-a-code" };
  const keys = payload.keys;
  const moved: Moved = { prefs: {} };
  if (SETTINGS_KEY in keys) {
    if (!isRecord(keys[SETTINGS_KEY])) return { ok: false, error: "not-a-code" };
    moved.settings = parseSettings(keys[SETTINGS_KEY]);
  }
  if (SAVED_PLACES_KEY in keys) {
    const places = parseSavedPlaces(keys[SAVED_PLACES_KEY]);
    if (!places) return { ok: false, error: "not-a-code" };
    if (countPlaces(places) + places.lists.length > 0) moved.places = places;
  }
  if (HISTORY_KEY in keys) {
    if (!Array.isArray(keys[HISTORY_KEY])) return { ok: false, error: "not-a-code" };
    const history = parseHistory(keys[HISTORY_KEY]);
    if (history.length > 0) moved.history = history;
  }
  for (const key of Object.values(DEVICE_PREFS)) {
    if (!(key in keys)) continue;
    const value = validPref(key, keys[key]);
    if (!value) return { ok: false, error: "not-a-code" };
    moved.prefs[key] = value;
  }
  return isEmpty(moved) ? { ok: false, error: "nothing" } : { ok: true, moved };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "12 saved places · 34 trips · settings": what a code holds. */
export function describe(moved: Moved): string {
  const parts: string[] = [];
  const places = moved.places ? countPlaces(moved.places) : 0;
  if (places > 0) parts.push(plural(places, "saved place", "saved places"));
  else if (moved.places) parts.push(plural(moved.places.lists.length, "list", "lists"));
  if (moved.history) parts.push(plural(moved.history.length, "trip", "trips"));
  if (moved.settings || Object.keys(moved.prefs).length > 0) parts.push("settings");
  return parts.join(" · ");
}

/** What adding a code here would write, and what it leaves as it is. */
export interface MovePlan {
  places: { added: number; same: number };
  trips: { added: number; same: number };
  /**
   * Settings and the small choices come over where this address still has the default, stored or
   * not; one changed here stays ("kept").
   */
  settings: "added" | "kept" | null;
  writes: { key: string; value: string }[];
  history: TripRecord[] | null;
}

export function planMove(storage: Get, moved: Moved): MovePlan {
  const writes: MovePlan["writes"] = [];
  const stored = (key: string): string | null => {
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  };
  /** What this address has for a setting: its own choice, or null while it has the default. */
  const chosen = (key: string): string | null => {
    const value = stored(key);
    if (value === null) return null;
    if (key !== SETTINGS_KEY) return value === PREF_DEFAULTS[key] ? null : value;
    const settings = JSON.stringify(parseSettings(readJson(storage, key)));
    return settings === JSON.stringify(DEFAULT_SETTINGS) ? null : settings;
  };
  let places = { added: 0, same: 0 };
  if (moved.places) {
    const here = parseSavedPlaces(readJson(storage, SAVED_PLACES_KEY)) ?? NO_SAVED_PLACES;
    const merged = mergeSavedPlaces(here, moved.places);
    places = { added: merged.added, same: merged.same };
    if (JSON.stringify(merged.saved) !== JSON.stringify(here)) writes.push({ key: SAVED_PLACES_KEY, value: JSON.stringify(merged.saved) });
  }
  let trips = { added: 0, same: 0 };
  let history: TripRecord[] | null = null;
  if (moved.history) {
    const merged = mergeHistory(parseHistory(readJson(storage, HISTORY_KEY)), moved.history);
    trips = { added: merged.added, same: merged.same };
    if (merged.added > 0) history = merged.records;
  }
  let settings: MovePlan["settings"] = null;
  const own: { key: string; value: string }[] = [];
  if (moved.settings) own.push({ key: SETTINGS_KEY, value: JSON.stringify(moved.settings) });
  for (const [key, value] of Object.entries(moved.prefs)) own.push({ key, value });
  if (own.length > 0) {
    const fresh = own.filter((w) => chosen(w.key) === null && stored(w.key) !== w.value);
    writes.push(...fresh);
    // The settings themselves decide what is said; a map switch alone doesn't make them "added".
    const settingsKept = moved.settings !== undefined && !fresh.some((w) => w.key === SETTINGS_KEY);
    settings = !settingsKept && fresh.length > 0 ? "added" : "kept";
  }
  return { places, trips, settings, writes, history };
}

/** "3 places and 4 trips are already here." and the like; empty when everything is new. */
export function planNote(plan: MovePlan): string {
  const notes: string[] = [];
  const already = [plan.places.same > 0 && plural(plan.places.same, "place", "places"), plan.trips.same > 0 && plural(plan.trips.same, "trip", "trips")].filter(Boolean);
  const one = plan.places.same + plan.trips.same === 1;
  if (already.length > 0) notes.push(`${already.join(" and ")} ${one ? "is already here and stays as it is." : "are already here and stay as they are."}`);
  if (plan.settings === "kept") notes.push("Your settings here stay as they are.");
  return notes.join(" ");
}

/** "3 saved places · 30 trips · settings": what adding wrote; empty when everything was here already. */
export function describeAdded(plan: MovePlan): string {
  const parts: string[] = [];
  if (plan.places.added > 0) parts.push(plural(plan.places.added, "saved place", "saved places"));
  if (plan.trips.added > 0) parts.push(plural(plan.trips.added, "trip", "trips"));
  if (plan.settings === "added") parts.push("settings");
  return parts.join(" · ");
}

/** Writes the plan. False when the browser wouldn't keep something (storage blocked or full). */
export function applyMove(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">, plan: MovePlan): boolean {
  try {
    for (const { key, value } of plan.writes) storage.setItem(key, value);
    if (plan.history) {
      // As after a trip: when storage is full, the oldest traces go first. Unchanged means nothing fitted.
      const before = storage.getItem(HISTORY_KEY);
      storeHistory(plan.history, storage);
      if (storage.getItem(HISTORY_KEY) === before) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** The old address, once its code is copied: a line saying where the app lives now, until closed. */
export const MOVED_KEY = "bike-project:moved:v1";

export function movedNoticeShown(storage: Get): boolean {
  try {
    return storage.getItem(MOVED_KEY) === "copied";
  } catch {
    return false;
  }
}

export function setMovedNotice(storage: Pick<Storage, "setItem">, state: "copied" | "dismissed"): void {
  try {
    storage.setItem(MOVED_KEY, state);
  } catch {
    // Storage blocked: the line shows until the page closes.
  }
}
