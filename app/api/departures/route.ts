import { NextResponse } from "next/server";

import type { ApiError, DeparturesRequest } from "@/lib/contract";
import { parseLatLon } from "@/lib/contract";
import { departures, TransitousError } from "@/lib/server/transitous";

function error(status: number, code: ApiError["error"]["code"], message: string) {
  return NextResponse.json<ApiError>({ error: { code, message } }, { status });
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const stopId = params.get("stopId");
  const at = params.get("at") === null ? null : parseLatLon(params.get("at"));
  const time = params.get("time");
  if (params.get("at") !== null && !at) return error(400, "bad_request", "at must be a valid lat,lon");
  if (!at && (!stopId || stopId.length > 200)) return error(400, "bad_request", "A valid stopId or at is required");
  if (!time || !Number.isFinite(Date.parse(time))) return error(400, "bad_request", "time must be an ISO 8601 date-time");
  const line = params.get("line") ?? undefined;
  const mode = params.get("mode") ?? undefined;
  const directionId = params.get("directionId") ?? undefined;
  if ((line && line.length > 40) || (directionId && directionId.length > 20) || (mode && !/^[A-Z_]{1,40}$/.test(mode))) {
    return error(400, "bad_request", "Invalid line, direction or mode");
  }

  // Rounded to the minute, so taps on the same leg or station share the server cache.
  const minute = new Date(Date.parse(time));
  minute.setUTCSeconds(0, 0);
  const req: DeparturesRequest = at
    ? { at, time: minute.toISOString() }
    : {
        stopId: stopId!,
        time: minute.toISOString(),
        ...(line ? { line } : {}),
        ...(directionId ? { directionId } : {}),
        ...(mode ? { mode } : {}),
      };
  try {
    return NextResponse.json(await departures(req));
  } catch (caught) {
    if (caught instanceof TransitousError) return error(caught.status, caught.code, caught.message);
    return error(500, "internal", "Unexpected server error");
  }
}
