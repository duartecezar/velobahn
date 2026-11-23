import { NextResponse } from "next/server";
import type { ApiError } from "@/lib/contract";

export function error(status: number, code: ApiError["error"]["code"], message: string) {
  return NextResponse.json<ApiError>({ error: { code, message } }, { status });
}
