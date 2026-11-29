import { NextResponse } from "next/server";
import { error } from "@/lib/server/api-response";

import { parseLatLon } from "@/lib/contract";
import { reverseGeocode, TransitousError } from "@/lib/server/transitous";

export async function GET(request: Request) {
  const at = parseLatLon(new URL(request.url).searchParams.get("at"));
  if (at === null) return error(400, "bad_request", "Missing or invalid at query parameter");

  try {
    return NextResponse.json(await reverseGeocode(at));
  } catch (caught) {
    if (caught instanceof TransitousError) return error(caught.status, caught.code, caught.message);
    return error(500, "internal", "Unexpected server error");
  }
}
