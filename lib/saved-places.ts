// Home/Work live only in this browser's localStorage (docs/decisions.md P10).

import type { Place } from "./contract";

export type SavedSlot = "home" | "work";
export type SavedPlaces = Partial<Record<SavedSlot, Place>>;

const STORAGE_KEY = "bike-project:saved-places:v1";

export function loadSavedPlaces(): SavedPlaces {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as SavedPlaces) : {};
  } catch {
    return {};
  }
}

export function storeSavedPlaces(places: SavedPlaces): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(places));
  } catch {
    // Storage blocked (private mode, quota): the places just won't persist.
  }
}
