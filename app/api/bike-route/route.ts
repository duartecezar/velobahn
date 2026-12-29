import { NextResponse } from "next/server";
import { error } from "@/lib/server/api-response";

import type { BikeRouteResponse } from "@/lib/contract";
import { parseLatLon } from "@/lib/contract";
import { distanceM } from "@/lib/geo";
import { bikeRoute } from "@/lib/server/brouter";

/** Berlin and around it: the only rides the app plans. */
const AREA = { south: 52.2, north: 52.85, west: 12.9, east: 13.95 };
const MAX_RIDE_M = 40_000;
const inArea = (p: { lat: number; lon: number }) => p.lat >= AREA.south && p.lat <= AREA.north && p.lon >= AREA.west && p.lon <= AREA.east;

/** brouter.de may take 12 s for each of a profile upload and a route, and is asked once more when overloaded. */
export const maxDuration = 45;

// A bike leg round the cobblestones, by BRouter. Any trouble there answers { route: null },
// never an error: the app then shows the options it has.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = parseLatLon(params.get("from"));
  const to = parseLatLon(params.get("to"));
  if (!from || !to || !inArea(from) || !inArea(to) || distanceM([from.lon, from.lat], [to.lon, to.lat]) > MAX_RIDE_M) {
    return error(400, "bad_request", "from and to must be in Berlin, at most 40 km apart");
  }
  let route = null;
  try {
    route = await bikeRoute(from, to);
  } catch {
    // No route, as for any other trouble.
  }
  return NextResponse.json<BikeRouteResponse>({ route });
}
