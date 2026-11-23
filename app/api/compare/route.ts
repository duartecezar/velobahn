import { NextResponse } from "next/server";
import { error } from "@/lib/server/api-response";

import { parseLatLon } from "@/lib/contract";
import { TransitousError, withoutBike } from "@/lib/server/transitous";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = parseLatLon(params.get("from"));
  const to = parseLatLon(params.get("to"));
  const time = params.get("time");
  if (!from || !to) return error(400, "bad_request", "Valid from and to coordinates are required");
  if (!time || !Number.isFinite(Date.parse(time)) || Math.abs(Date.parse(time) - Date.now()) > 3_600_000) {
    return error(400, "bad_request", "time must be an ISO 8601 date-time within the hour");
  }
  try {
    return NextResponse.json(await withoutBike({ from, to, time }));
  } catch (caught) {
    if (caught instanceof TransitousError) return error(caught.status, caught.code, caught.message);
    return error(500, "internal", "Unexpected server error");
  }
}
