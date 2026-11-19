import { NextResponse } from "next/server";

import type { ApiError } from "@/lib/contract";
import { parseLatLon } from "@/lib/contract";
import { trainStatus } from "@/lib/server/bvg";
import type { TrainCheck } from "@/lib/train-status";

function error(status: number, code: ApiError["error"]["code"], message: string) {
  return NextResponse.json<ApiError>({ error: { code, message } }, { status });
}

const PRODUCTS = new Set(["suburban", "subway", "tram", "bus", "ferry", "regional"]);

// Whether the rider's train runs, and from which platform, by the BVG. Any trouble there answers "unknown", never an error:
// the app then carries on as it would without the check.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const at = parseLatLon(params.get("at"));
  const station = params.get("station") ?? "";
  const line = params.get("line") ?? "";
  const time = params.get("time") ?? "";
  const product = params.get("product") ?? "";
  const headsign = params.get("headsign") ?? undefined;
  // "platform": a route card opened, for a train leg Transitous has no platform for; its own daily limit.
  const purpose = params.get("for") === "platform" ? "platform" : "check";
  const planned = Date.parse(time);
  if (!at || !line || line.length > 20 || station.length > 120 || (headsign?.length ?? 0) > 120 || !PRODUCTS.has(product)) {
    return error(400, "bad_request", "at, line, time and product are required");
  }
  if (!Number.isFinite(planned) || Math.abs(planned - Date.now()) > 6 * 3600_000) {
    return error(400, "bad_request", "time must be an ISO 8601 date-time within six hours");
  }
  let check: TrainCheck = { status: "unknown" };
  try {
    check = await trainStatus({ lat: at.lat, lon: at.lon, station, line, time, headsign, product }, purpose);
  } catch {
    // Unknown, as for any other trouble.
  }
  return NextResponse.json(check);
}
