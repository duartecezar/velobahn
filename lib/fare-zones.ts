// How far a route's trains go in the VBB's fare zones, for the bike ticket (docs/decisions.md P7):
// Berlin AB, zone C, or beyond. Each stop a train passes (boarding, on the way and getting off)
// takes the zone of the nearest VBB station (scripts/build-fare-zones.mjs); a train passing
// through zone C counts. A/B doesn't matter for a bike ticket. This file is the part without the
// data file, so the tests can give it their own.

import type { Itinerary, LatLon } from "./contract";
import { distanceM } from "./geo";

export type FareZone = "AB" | "C" | "beyond";
/** [lon, lat, zone]: 0 Berlin AB, 1 zone C, 2 beyond. */
export type ZoneRow = [number, number, 0 | 1 | 2];

const ZONES: FareZone[] = ["AB", "C", "beyond"];
/** A stop takes the zone of a station this close; further from any, it says nothing. */
const STATION_M = 300;
/** The index's cells, about 700 m by 1100 m. */
const CELL = 0.01;

export interface ZoneIndex {
  cells: Map<string, ZoneRow[]>;
}

const cellOf = (lon: number, lat: number) => `${Math.floor(lon / CELL)},${Math.floor(lat / CELL)}`;

export function zoneIndex(rows: ZoneRow[]): ZoneIndex {
  const cells = new Map<string, ZoneRow[]>();
  for (const row of rows) {
    const key = cellOf(row[0], row[1]);
    const cell = cells.get(key);
    if (cell) cell.push(row);
    else cells.set(key, [row]);
  }
  return { cells };
}

/** The zone of the station nearest a stop, within 300 m; null when none is that close. */
export function zoneAt(index: ZoneIndex, p: LatLon): FareZone | null {
  const [cx, cy] = [Math.floor(p.lon / CELL), Math.floor(p.lat / CELL)];
  let best: { d: number; zone: FareZone } | null = null;
  for (let x = cx - 1; x <= cx + 1; x++) {
    for (let y = cy - 1; y <= cy + 1; y++) {
      for (const [lon, lat, zone] of index.cells.get(`${x},${y}`) ?? []) {
        const d = distanceM([lon, lat], [p.lon, p.lat]);
        if (d <= STATION_M && (!best || d < best.d)) best = { d, zone: ZONES[zone] };
      }
    }
  }
  return best?.zone ?? null;
}

/** The farthest zone a route's trains reach; null without trains or when no stop is known. */
export function routeZone(itinerary: Itinerary, index: ZoneIndex): FareZone | null {
  let far = -1;
  for (const leg of itinerary.legs) {
    if (leg.mode !== "TRANSIT") continue;
    for (const stop of [leg.from, ...(leg.stops ?? []), leg.to]) {
      const zone = zoneAt(index, stop);
      if (zone) far = Math.max(far, ZONES.indexOf(zone));
    }
  }
  return far === -1 ? null : ZONES[far];
}

/** The route with the farthest zone of its trains, when known. */
export function withFareZone(itinerary: Itinerary, index: ZoneIndex): Itinerary {
  const fareZone = routeZone(itinerary, index);
  return fareZone ? { ...itinerary, fareZone } : itinerary;
}
