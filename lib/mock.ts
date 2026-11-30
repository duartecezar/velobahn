// Fake API data for building the UI without calling Transitous.
// Enabled with NEXT_PUBLIC_MOCK_API=1 (see lib/api-client.ts).

import type { GeocodeResponse, Itinerary, Leg, Place, PlanRequest, PlanResponse } from "./contract";

const PLACES: Place[] = [
  { id: "mock-1", kind: "address", name: "Platz der Republik 1", detail: "11011 Berlin, Tiergarten", lat: 52.5186, lon: 13.3762 },
  { id: "mock-2", kind: "stop", name: "S+U Alexanderplatz", detail: "Berlin", lat: 52.5219, lon: 13.4133 },
  { id: "mock-3", kind: "stop", name: "Potsdam Hauptbahnhof", detail: "Potsdam", lat: 52.3917, lon: 13.0669 },
  { id: "mock-4", kind: "place", name: "Park Sanssouci", detail: "Potsdam", lat: 52.4045, lon: 13.0385 },
  { id: "mock-5", kind: "address", name: "Friedrichstraße 100", detail: "10117 Berlin, Mitte", lat: 52.5181, lon: 13.3884 },
];

export function mockGeocode(q: string): GeocodeResponse {
  const needle = q.trim().toLowerCase();
  return { places: PLACES.filter((p) => `${p.name} ${p.detail ?? ""}`.toLowerCase().includes(needle)) };
}

function leg(
  mode: Leg["mode"],
  from: [string, number, number],
  to: [string, number, number],
  start: Date,
  minutes: number,
  extra: Partial<Leg> = {},
): Leg {
  const end = new Date(start.getTime() + minutes * 60_000);
  return {
    mode,
    from: { name: from[0], lat: from[1], lon: from[2] },
    to: { name: to[0], lat: to[1], lon: to[2] },
    startTime: start.toISOString(),
    endTime: end.toISOString(),
    durationSec: minutes * 60,
    geometry: [
      [from[2], from[1]],
      [(from[2] + to[2]) / 2 + 0.003, (from[1] + to[1]) / 2],
      [to[2], to[1]],
    ],
    realTime: false,
    ...extra,
  };
}

function mockItinerary(req: PlanRequest, startOffsetMin: number): Itinerary {
  const origin: [string, number, number] = ["Start", req.from.lat, req.from.lon];
  const dest: [string, number, number] = ["Destination", req.to.lat, req.to.lon];
  const friedrichstr: [string, number, number] = ["S Friedrichstraße", 52.5203, 13.3869];
  const wannsee: [string, number, number] = ["S Wannsee", 52.4213, 13.1793];
  const wannseeRe: [string, number, number] = ["S Wannsee (Gleis 3)", 52.4209, 13.1797];
  const potsdam: [string, number, number] = ["Potsdam Hbf", 52.3917, 13.0669];

  const base = req.time ? new Date(req.time) : new Date();
  let t = new Date(base.getTime() + startOffsetMin * 60_000);
  const legs: Leg[] = [];
  const push = (l: Leg) => {
    legs.push(l);
    t = new Date(l.endTime);
  };
  push(leg("BIKE", origin, friedrichstr, t, 9, { distanceM: 2400 }));
  push(leg("TRANSIT", friedrichstr, wannsee, new Date(t.getTime() + 3 * 60_000), 27, {
    transitMode: "SUBURBAN", lineName: "S7", headsign: "S Potsdam Hauptbahnhof", color: "#816DA6", agencyName: "S-Bahn Berlin",
  }));
  push(leg("WALK", wannsee, wannseeRe, t, 3, { distanceM: 120 }));
  push(leg("TRANSIT", wannseeRe, potsdam, new Date(t.getTime() + 4 * 60_000), 7, {
    transitMode: "REGIONAL_RAIL", lineName: "RE1", headsign: "Brandenburg Hbf", color: "#E3000F", agencyName: "DB Regio",
  }));
  push(leg("BIKE", potsdam, dest, t, 6, { distanceM: 1500 }));

  const startTime = legs[0].startTime;
  const endTime = legs[legs.length - 1].endTime;
  return {
    startTime,
    endTime,
    durationSec: (new Date(endTime).getTime() - new Date(startTime).getTime()) / 1000,
    transfers: 1,
    legs,
  };
}

export function mockPlan(req: PlanRequest): PlanResponse {
  return { itineraries: [mockItinerary(req, 0), mockItinerary(req, 10)] };
}
