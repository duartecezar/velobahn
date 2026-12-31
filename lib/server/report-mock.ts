import "server-only";

import type { ReportDeps } from "@/lib/server/report";
import type { CountDeps } from "@/lib/server/usage";

// Development's stand-in for the reports and the daily counts (SYNC_MOCK=1 with `next dev` only;
// lib/server/supabase.ts): kept in this server's memory and logged, to click through the form.

export function mockReportDeps(): ReportDeps {
  const rows: unknown[] = [];
  return {
    store: {
      async claim(report, limit) {
        if (rows.length >= limit) return false;
        rows.push(report);
        console.info(`[report] #${rows.length}`, JSON.stringify(report));
        return true;
      },
    },
  };
}

export function mockCountDeps(): CountDeps {
  const counts = new Map<string, number>();
  return {
    async add(names, limit) {
      for (const name of new Set(names)) {
        if (!counts.has(name) && counts.size >= limit) continue;
        counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      console.info("[counts]", JSON.stringify(Object.fromEntries(counts)));
    },
  };
}
