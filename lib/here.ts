// "Your location" as a start or destination, like in Google Maps. The position
// is read from the device when a route is searched; until then it has no
// coordinates.

import type { Place } from "./contract";

export const HERE_ID = "here";

/** The browser's own timeout doesn't count the time its permission question stays open. */
const NO_ANSWER_MS = 30_000;

export const HERE: Place = { id: HERE_ID, kind: "place", name: "Your location", lat: Number.NaN, lon: Number.NaN };

export function isHere(place: Place | null | undefined): boolean {
  return place?.id === HERE_ID;
}

/** True when the place has real coordinates (a "Your location" that has been located, or any other place). */
export function isLocated(place: Place): boolean {
  return Number.isFinite(place.lat) && Number.isFinite(place.lon);
}

export class LocationError extends Error {}

/** One position fix for "Your location". Asks for permission the first time. */
export function locateHere(): Promise<Place> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) {
      reject(new LocationError("This browser can't share your location. Type a start address instead."));
      return;
    }
    const noAnswer = setTimeout(
      () => reject(new LocationError("No answer about your location. Allow it for this browser in your phone's settings, or type a start address.")),
      NO_ANSWER_MS,
    );
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(noAnswer);
        resolve({ ...HERE, lat: pos.coords.latitude, lon: pos.coords.longitude });
      },
      (err) => {
        clearTimeout(noAnswer);
        reject(
          new LocationError(
            err.code === err.PERMISSION_DENIED
              ? "Location is blocked. Allow it for this site, or type a start address."
              : "Couldn't find your location. Try again, or type a start address.",
          ),
        );
      },
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 15_000 },
    );
  });
}

/** Locate quietly on page load, but only if the user already allowed it (no permission prompt). */
export async function locateHereIfAllowed(): Promise<Place | null> {
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" });
    if (status?.state !== "granted") return null;
    return await locateHere();
  } catch {
    return null;
  }
}
