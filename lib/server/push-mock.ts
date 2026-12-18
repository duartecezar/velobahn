import "server-only";

import type { PushDeps, PushRow } from "@/lib/server/push";

// Development's stand-in for push's table (SYNC_MOCK=1 with `next dev` only; lib/server/supabase.ts):
// rows in this server's memory, VAPID keys made at start, and notifications logged instead of sent.

export async function mockPushDeps(): Promise<PushDeps> {
  const webpush = (await import("web-push")).default;
  const keys = webpush.generateVAPIDKeys();
  const rows = new Map<string, PushRow & { lastSentOn: string | null }>();
  let ids = 0;
  return {
    publicKey: keys.publicKey,
    cronSecret: "dev",
    store: {
      async upsert(sub, ticketEnd) {
        const row = rows.get(sub.endpoint);
        rows.set(sub.endpoint, { id: row?.id ?? String(++ids), ...sub, ticketEnd, lastSentOn: row?.ticketEnd === ticketEnd ? row.lastSentOn : null });
      },
      remove: async (endpoint) => void rows.delete(endpoint),
      async claimDue(today, tomorrow) {
        const due = [...rows.values()].filter((r) => (r.ticketEnd === today || r.ticketEnd === tomorrow) && r.lastSentOn !== today);
        for (const r of due) r.lastSentOn = today;
        return due;
      },
      async removeById(id) {
        for (const [endpoint, r] of rows) if (r.id === id) rows.delete(endpoint);
      },
      async removeEndedBefore(date) {
        let n = 0;
        for (const [endpoint, r] of rows) if (r.ticketEnd < date) (rows.delete(endpoint), n++);
        return n;
      },
    },
    async send(row, payload) {
      console.log(`[push stand-in] to …${row.endpoint.slice(-8)}: ${payload}`);
      return { ok: true };
    },
  };
}
