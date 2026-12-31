import "server-only";

import { NextResponse } from "next/server";
import { readReport, REPORT_MAX_BODY_CHARS, type ReportBody } from "@/lib/report";
import { error } from "@/lib/server/api-response";
import { ipLimit, jsonObject } from "@/lib/server/ip-limit";

// "Report a problem" on our server (v0.8.0, lib/report.ts). A report is checked, counted against
// the IP's five a day in memory and the app's hundred a day in the table, and kept: its text, the
// app version and, if attached, the search as shown. Never the IP or anything else about the rider.
// The table is passed in: Supabase on Vercel (lib/server/supabase.ts), a stand-in in the tests.

/** Reports per IP and UTC day, counted on this server: no IP is stored. */
export const REPORTS_PER_IP = 5;
/** Reports a Berlin day for the whole app, counted in the table (report_claim). */
export const REPORTS_PER_DAY = 100;

export interface ReportDeps {
  store: {
    /** Kept, unless the day's REPORTS_PER_DAY are taken: then false and nothing kept. */
    claim(report: ReportBody, limit: number): Promise<boolean>;
  };
  now?: () => number;
}

export const reportNotConfigured = () => error(503, "unavailable", "reports aren't set up on this server");

export function reportRoutes(deps: ReportDeps) {
  const perIp = ipLimit(REPORTS_PER_IP, deps.now);
  return {
    /** POST /api/report {text, version, search?}: kept for 180 days. */
    async POST(request: Request): Promise<Response> {
      if (!perIp.take(request)) return error(429, "rate_limited", "too many reports today");
      const report = readReport(await jsonObject(request, REPORT_MAX_BODY_CHARS));
      if (!report) return error(400, "bad_request", "text of 1 to 1000 characters, the app version, and maybe the search as shown");
      if (!(await deps.store.claim(report, REPORTS_PER_DAY))) return error(429, "rate_limited", "too many reports today");
      return NextResponse.json({ ok: true }, { status: 201 });
    },
  };
}
