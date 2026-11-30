import { connection, NextResponse } from "next/server";
import { error } from "@/lib/server/api-response";

import type { ElevatorStatusResponse, Itinerary, Leg, LegPlace, StationLeg } from "@/lib/contract";
import { fastaReport } from "@/lib/elevator-status";
import { stationChecks } from "@/lib/elevators";
import { elevatorData } from "@/lib/server/elevators";
import { fasta } from "@/lib/server/fasta";

/** A route has a handful of legs; more is not a route. */
const MAX_LEGS = 20;

const text = (value: unknown, max: number) => typeof value === "string" && value.length > 0 && value.length <= max;
const coordinate = (value: unknown, limit: number) => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;

function place(raw: unknown): LegPlace | null {
  const p = raw as Partial<LegPlace> | null;
  if (!p || !text(p.name, 200) || !coordinate(p.lat, 90) || !coordinate(p.lon, 180)) return null;
  if ((p.track !== undefined && !text(p.track, 10)) || (p.scheduledTrack !== undefined && !text(p.scheduledTrack, 10))) return null;
  return {
    name: p.name!,
    lat: p.lat!,
    lon: p.lon!,
    ...(p.track ? { track: p.track } : {}),
    ...(p.scheduledTrack ? { scheduledTrack: p.scheduledTrack } : {}),
  };
}

function leg(raw: unknown): StationLeg | null {
  const l = raw as Partial<StationLeg> | null;
  if (!l || (l.mode !== "BIKE" && l.mode !== "WALK" && l.mode !== "TRANSIT")) return null;
  if (l.transitMode !== undefined && !text(l.transitMode, 40)) return null;
  const from = place(l.from);
  const to = place(l.to);
  if (!from || !to) return null;
  return { mode: l.mode, ...(l.transitMode ? { transitMode: l.transitMode } : {}), from, to };
}

// A trip's elevator check (components/TripPanel.tsx): the stations of what is left of the route, as
// a route search gives them, with whether their elevators work now (DB FaSta). Without FaSta's answer
// (no keys, its daily limit, any trouble) `live` is false and the trip changes nothing.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { legs?: unknown } | null;
  const legs = Array.isArray(body?.legs) && body.legs.length <= MAX_LEGS ? body.legs.map(leg) : null;
  if (!legs || legs.some((l) => l === null)) return error(400, "bad_request", "legs must be a route's legs");
  const snapshot = await fasta.snapshot().catch(() => null);
  if (!snapshot) return NextResponse.json<ElevatorStatusResponse>({ live: false, stations: [] });
  // Only the legs' kinds and stops are read (lib/elevators.ts, stationChecks).
  const itinerary = { legs: legs as Leg[] } as Itinerary;
  return NextResponse.json<ElevatorStatusResponse>({ live: true, stations: stationChecks(itinerary, elevatorData, snapshot.states) });
}

// Whether FaSta answers on this deployment, and how its elevators match ours: never the keys.
export async function GET() {
  await connection();
  const snapshot = await fasta.snapshot().catch(() => null);
  const info = fasta.info();
  if (!snapshot) return NextResponse.json({ ...info, live: false });
  return NextResponse.json({
    ...info,
    live: true,
    fetchedAt: new Date(snapshot.fetchedAt).toISOString(),
    byArea: snapshot.byArea,
    ...fastaReport(elevatorData, snapshot.facilities, snapshot.states),
  });
}
