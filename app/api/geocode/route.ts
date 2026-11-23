import { NextResponse } from "next/server";
import { error } from "@/lib/server/api-response";

import { parseLatLon } from "@/lib/contract";
import { geocode, TransitousError } from "@/lib/server/transitous";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = params.get("q");
  if (q === null) return error(400, "bad_request", "Missing q query parameter");

  const nearValue = params.get("near");
  const parsedNear = nearValue === null ? undefined : parseLatLon(nearValue);
  if (parsedNear === null) return error(400, "bad_request", "Invalid near query parameter");

  try {
    return NextResponse.json(await geocode(q, parsedNear));
  } catch (caught) {
    if (caught instanceof TransitousError) return error(caught.status, caught.code, caught.message);
    return error(500, "internal", "Unexpected server error");
  }
}
