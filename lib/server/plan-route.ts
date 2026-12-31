import "server-only";

import { NextResponse } from "next/server";
import { error } from "@/lib/server/api-response";

import type { PlanRequest } from "@/lib/contract";
import { parseLatLon } from "@/lib/contract";
import { plan, TransitousError } from "@/lib/server/transitous";
import { TRAIN_TYPES, validSpeed, type TrainType } from "@/lib/settings";
import { planNames } from "@/lib/usage-counts";

/**
 * GET /api/plan: the route search. Each search that reaches Transitous is counted afterwards
 * (lib/usage-counts.ts, planNames): `count` gets the names, never the request; the answer is the same.
 */
export async function planGet(request: Request, count: (names: string[]) => void = () => {}) {
  const params = new URL(request.url).searchParams;
  const from = parseLatLon(params.get("from"));
  const to = parseLatLon(params.get("to"));
  if (!from || !to) return error(400, "bad_request", "Valid from and to coordinates are required");

  const time = params.get("time") ?? undefined;
  const isoDateTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (time !== undefined && (!isoDateTime.test(time) || !Number.isFinite(Date.parse(time)))) {
    return error(400, "bad_request", "time must be an ISO 8601 date-time");
  }
  const arriveByValue = params.get("arriveBy");
  if (arriveByValue !== null && arriveByValue !== "true" && arriveByValue !== "false") {
    return error(400, "bad_request", "arriveBy must be true or false");
  }

  const bikeOnlyValue = params.get("bikeOnly");
  if (bikeOnlyValue !== null && bikeOnlyValue !== "true" && bikeOnlyValue !== "false") {
    return error(400, "bad_request", "bikeOnly must be true or false");
  }

  const profilesValue = params.get("profiles");
  if (profilesValue !== null && profilesValue !== "true" && profilesValue !== "false") {
    return error(400, "bad_request", "profiles must be true or false");
  }

  const speedValue = params.get("speed");
  const speedKmh = speedValue === null ? undefined : Number(speedValue);
  if (speedKmh !== undefined && !validSpeed(speedKmh)) return error(400, "bad_request", "speed must be 8 to 25 km/h");

  const avoidValue = params.get("avoid");
  const avoid = avoidValue ? avoidValue.split(",") : [];
  if (!avoid.every((t) => TRAIN_TYPES.some((type) => type.id === t)) || new Set(avoid).size >= TRAIN_TYPES.length) {
    return error(400, "bad_request", "avoid must list some of sbahn, ubahn, regional, tram, not all");
  }

  const planRequest: PlanRequest = {
    from,
    to,
    ...(time ? { time } : {}),
    ...(arriveByValue === "true" ? { arriveBy: true } : {}),
    ...(bikeOnlyValue === "true" ? { bikeOnly: true } : {}),
    ...(profilesValue === "true" ? { profiles: true } : {}),
    ...(speedKmh !== undefined ? { speedKmh: Math.round(speedKmh * 10) / 10 } : {}),
    ...(avoid.length > 0 ? { avoid: [...new Set(avoid)].sort() as TrainType[] } : {}),
  };
  try {
    const found = await plan(planRequest);
    const none = found.itineraries.length === 0 && !found.leastCycling?.length && !found.bikesUnknown?.length;
    count(planNames(none ? { kind: "none" } : { kind: "found" }));
    return NextResponse.json(found);
  } catch (caught) {
    if (caught instanceof TransitousError) {
      count(planNames({ kind: "error", code: caught.code }));
      return error(caught.status, caught.code, caught.message);
    }
    count(planNames({ kind: "error", code: "internal" }));
    return error(500, "internal", "Unexpected server error");
  }
}
