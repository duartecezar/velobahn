import { NextResponse } from "next/server";

import type { ApiError } from "@/lib/contract";
import { parseLatLon } from "@/lib/contract";
import { weatherAt, WeatherLimitError } from "@/lib/server/weather";

function error(status: number, code: ApiError["error"]["code"], message: string) {
  return NextResponse.json<ApiError>({ error: { code, message } }, { status });
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const at = parseLatLon(`${params.get("lat")},${params.get("lon")}`);
  if (!at) return error(400, "bad_request", "Valid lat and lon are required");
  try {
    const weather = await weatherAt(at.lat, at.lon);
    return weather ? NextResponse.json({ weather }) : error(502, "upstream_error", "No weather right now");
  } catch (caught) {
    if (caught instanceof WeatherLimitError) return error(429, "rate_limited", caught.message);
    return error(500, "internal", "Unexpected server error");
  }
}
