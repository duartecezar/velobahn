// Staying on past the station to get off at (owner, 2026-12-04), or on another train after the lines
// split (roadmap, 2026-12-16). lib/trip.ts sees them (stayedOn: a firm fix at train speed 500 m past
// that station; onAnotherTrain: 300 m off our line). The trip then asks for a new route from the next
// station the train reaches, from the S-Bahn and U-Bahn stations the map already draws
// (public/transit-berlin.json), timed for when the train gets there; with none known, from where the
// rider is. No call beyond that one new route.

import { distanceM, type LonLat } from "./geo";

export interface Station {
  name: string;
  at: LonLat;
}

/** Standing this close to a station, it is the one. */
const AT_STATION_M = 150;
/** A station further ahead than this isn't taken for the next one: it may be on another line. */
const NEXT_WITHIN_M = 4000;
/** A train between stations averages about this (43 km/h), for when it reaches the next one. */
export const TRAIN_MPS = 12;

/** The stations of the network file: its named points. */
export function stationsOf(file: unknown): Station[] {
  const features = (file as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  return features.flatMap((f): Station[] => {
    const name = f?.properties?.name;
    const c = f?.geometry?.type === "Point" ? f.geometry.coordinates : null;
    return typeof name === "string" && Array.isArray(c) && typeof c[0] === "number" && typeof c[1] === "number"
      ? [{ name, at: [c[0], c[1]] }]
      : [];
  });
}

/**
 * The next station of a train that has passed `passed` and is at `position`: the one it stands at,
 * else the nearest one ahead (further from `passed`, in the direction it is going), within 4 km.
 */
export function nextStationAhead(stations: Station[], passed: LonLat, position: LonLat): Station | null {
  const here = stations.find((s) => distanceM(s.at, position) <= AT_STATION_M && distanceM(s.at, passed) > AT_STATION_M);
  if (here) return here;
  // Ahead: the station is on the far side of the position, seen from the station passed (flat, at Berlin's scale).
  const scale = Math.cos((position[1] * Math.PI) / 180);
  const dir = [(position[0] - passed[0]) * scale, position[1] - passed[1]];
  const ahead = stations.filter((s) => {
    const to = [(s.at[0] - position[0]) * scale, s.at[1] - position[1]];
    return to[0] * dir[0] + to[1] * dir[1] > 0 && distanceM(s.at, position) <= NEXT_WITHIN_M;
  });
  ahead.sort((a, b) => distanceM(a.at, position) - distanceM(b.at, position));
  return ahead[0] ?? null;
}

/** The banner's note (roadmap, 2026-12-16): "You stayed on: new route from Wuhlheide". */
export function stayedOnText(station: string | null): string {
  return station ? `You stayed on: new route from ${station}` : "You stayed on: new route";
}

/** The banner's note (roadmap, 2026-12-16): "You're on another train: new route from Lichtenberg". */
export function otherTrainText(station: string | null): string {
  return station ? `You're on another train: new route from ${station}` : "You're on another train: new route";
}
