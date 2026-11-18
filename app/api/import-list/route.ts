import { NextResponse } from "next/server";

import type { ApiError, ImportListResponse } from "@/lib/contract";
import { ListFormatError, parseListLink } from "@/lib/google-list";
import { GoogleError, importGoogleList, ImportLimitError, ListNotFoundError } from "@/lib/server/google-list";

function error(status: number, code: ApiError["error"]["code"], message: string) {
  return NextResponse.json<ApiError>({ error: { code, message } }, { status });
}

// POST, so the link stays out of request logs. The answer is never cached: it is someone's list.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { url?: unknown } | null;
  const link = typeof body?.url === "string" && body.url.length <= 2000 ? parseListLink(body.url) : null;
  if (!link) return error(400, "bad_request", "Paste the link of a shared Google Maps list (maps.app.goo.gl/…).");
  try {
    const list = await importGoogleList(link);
    return NextResponse.json<ImportListResponse>({ list }, { headers: { "Cache-Control": "no-store" } });
  } catch (caught) {
    if (caught instanceof ImportLimitError) return error(429, "rate_limited", "Too many imports today. Try again tomorrow.");
    if (caught instanceof ListNotFoundError)
      return error(404, "not_found", "No list found at this link. Check that the list is shared (Share → Copy link) and try again.");
    if (caught instanceof ListFormatError || caught instanceof GoogleError)
      return error(502, "upstream_error", "Google Maps didn't send the list in a form this app can read. Nothing was saved. Try again later.");
    return error(500, "internal", "Unexpected server error. Nothing was saved.");
  }
}
