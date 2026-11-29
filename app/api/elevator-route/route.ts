import { NextResponse } from "next/server";
import { error } from "@/lib/server/api-response";

import type { BikeRouteResponse } from "@/lib/contract";
import { parseLatLon } from "@/lib/contract";
import { distanceM } from "@/lib/geo";
import { elevatorRoute } from "@/lib/server/brouter";

/** Berlin and around it: the only rides the app plans. */
const AREA = { south: 52.2, north: 52.85, west: 12.9, east: 13.95 };
/** The piece to an elevator is short: from the bike leg's line to the station. */
const MAX_PIECE_M = 1500;
const inArea = (p: { lat: number; lon: number }) => p.lat >= AREA.south && p.lat <= AREA.north && p.lon >= AREA.west && p.lon <= AREA.east;

// The ride from a bike leg to its station's elevator (lib/elevator-legs.ts), by BRouter. Any
// trouble there answers { route: null }, never an error: the leg then stays as it was.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = parseLatLon(params.get("from"));
  const to = parseLatLon(params.get("to"));
  if (!from || !to || !inArea(from) || !inArea(to) || distanceM([from.lon, from.lat], [to.lon, to.lat]) > MAX_PIECE_M) {
    return error(400, "bad_request", "from and to must be in Berlin, at most 1.5 km apart");
  }
  let route = null;
  try {
    route = await elevatorRoute(from, to);
  } catch {
    // No route, as for any other trouble.
  }
  return NextResponse.json<BikeRouteResponse>({ route });
}
