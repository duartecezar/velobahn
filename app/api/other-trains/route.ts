import { NextResponse } from "next/server";

import type { ApiError, OtherTrain, OtherTrainsResponse } from "@/lib/contract";
import { parseLatLon } from "@/lib/contract";
import { OTHER_TRAIN_PRODUCTS } from "@/lib/other-trains";
import { otherTrains } from "@/lib/server/bvg";

function error(status: number, code: ApiError["error"]["code"], message: string) {
  return NextResponse.json<ApiError>({ error: { code, message } }, { status });
}

// Other trains from a train leg's boarding station to its get-off station, by the BVG. Any trouble there answers
// an empty list, never an error: the app then leaves the section out.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const from = parseLatLon(params.get("from"));
  const to = parseLatLon(params.get("to"));
  const fromName = params.get("fromName") ?? "";
  const toName = params.get("toName") ?? "";
  const line = params.get("line") ?? undefined;
  const time = params.get("time") ?? "";
  const product = params.get("product") ?? "";
  const when = Date.parse(time);
  if (!from || !to || fromName.length > 120 || toName.length > 120 || (line?.length ?? 0) > 20 || !OTHER_TRAIN_PRODUCTS.includes(product)) {
    return error(400, "bad_request", "from, to, time and product are required");
  }
  if (!Number.isFinite(when) || Math.abs(when - Date.now()) > 6 * 3600_000) {
    return error(400, "bad_request", "time must be an ISO 8601 date-time within six hours");
  }
  let trains: OtherTrain[] = [];
  try {
    trains = await otherTrains({
      from: { ...from, station: fromName },
      to: { ...to, station: toName },
      line,
      time,
      product,
    });
  } catch {
    // None, as for any other trouble.
  }
  return NextResponse.json<OtherTrainsResponse>({ trains });
}
