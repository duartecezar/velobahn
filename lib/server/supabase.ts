import "server-only";

import { cronRoute, pushRoutes, type PushDeps } from "@/lib/server/push";
import { reportRoutes, type ReportDeps } from "@/lib/server/report";
import { countRoutes, type CountDeps } from "@/lib/server/usage";
import { syncRoutes, type SyncDeps } from "@/lib/server/sync";

// Supabase (Frankfurt, eu-central-1) behind our sync routes: the sign-in checks each token, and the
// table sync_blobs (supabase/migrations) holds the locked copies. Only this server reaches the
// table, with the service role key, which never leaves it; the table has row-level security on and
// no policies, so the app's public key can't read it. Its settings come from the environment (set
// by the Vercel Marketplace); without them there is no sync, and nothing else changes.

function config() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
  return url && key ? { url, key } : null;
}

async function supabaseDeps(url: string, key: string): Promise<SyncDeps> {
  // Loaded only where sync is set up.
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return {
    auth: {
      async user(token) {
        const { data, error } = await db.auth.getUser(token);
        return error || !data.user ? null : { id: data.user.id };
      },
      async deleteUser(id) {
        const { error } = await db.auth.admin.deleteUser(id);
        if (error) throw error;
      },
    },
    store: {
      async get(userId, limit) {
        // Counted and read in one call (sync_get): one row, `limited` or the copy (version null: none).
        const { data, error } = await db.rpc("sync_get", { p_user: userId, p_limit: limit });
        if (error) throw error;
        const row = (Array.isArray(data) ? data[0] : data) as { limited: boolean; version: number | null; iv: string; ciphertext: string; size: number; updated_at: string } | null;
        if (row?.limited) return "limited";
        return row && row.version !== null
          ? { version: Number(row.version), iv: row.iv, ciphertext: row.ciphertext, size: row.size, updatedAt: new Date(row.updated_at).toISOString() }
          : null;
      },
      async put(userId, blob, ifVersion, limit) {
        // Counted and put in one call (sync_put): two phones can't both win the same version.
        const { data, error } = await db.rpc("sync_put", { p_user: userId, p_if_version: ifVersion, p_iv: blob.iv, p_ciphertext: blob.ciphertext, p_size: blob.size, p_limit: limit });
        if (error) throw error;
        // -1: over the day's limit; null: not the copy's version.
        return data === null ? null : Number(data) === -1 ? "limited" : Number(data);
      },
      async remove(userId) {
        const { error } = await db.from("sync_blobs").delete().eq("user_id", userId);
        if (error) throw error;
      },
    },
  };
}

let routes: Promise<ReturnType<typeof syncRoutes> | null> | undefined;

/** The sync routes, or null without the project's settings. One set per server instance, for the day's counts. */
export function syncServer(): Promise<ReturnType<typeof syncRoutes> | null> {
  if (routes === undefined) {
    const c = config();
    // Development's stand-in, never in a build: `next build` sets NODE_ENV to production.
    if (process.env.SYNC_MOCK === "1" && process.env.NODE_ENV === "development") routes = import("@/lib/server/sync-mock").then((m) => syncRoutes(m.mockDeps));
    else routes = c ? supabaseDeps(c.url, c.key).then(syncRoutes) : Promise.resolve(null);
  }
  return routes;
}

// The bike ticket's notifications (lib/server/push.ts): the table push_subscriptions, and web-push
// with the project's VAPID keys. Without the database or the keys, no notifications are offered.

function pushKeys() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  return publicKey && privateKey ? { publicKey, privateKey } : null;
}

async function pushDeps(url: string, key: string, vapid: { publicKey: string; privateKey: string }): Promise<PushDeps> {
  const [{ createClient }, webpush] = await Promise.all([import("@supabase/supabase-js"), import("web-push")]);
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return {
    publicKey: vapid.publicKey,
    cronSecret: process.env.CRON_SECRET || null,
    store: {
      async upsert(sub, ticketEnd) {
        const { error } = await db.rpc("push_upsert", { p_endpoint: sub.endpoint, p_p256dh: sub.p256dh, p_auth: sub.auth, p_ticket_end: ticketEnd });
        if (error) throw error;
      },
      async remove(endpoint) {
        const { error } = await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
        if (error) throw error;
      },
      async claimDue(today, tomorrow) {
        const { data, error } = await db.rpc("push_claim", { p_today: today, p_tomorrow: tomorrow });
        if (error) throw error;
        return ((data ?? []) as { id: string; endpoint: string; p256dh: string; auth: string; ticket_end: string }[]).map((r) => ({
          id: r.id,
          endpoint: r.endpoint,
          p256dh: r.p256dh,
          auth: r.auth,
          ticketEnd: r.ticket_end,
        }));
      },
      async removeById(id) {
        const { error } = await db.from("push_subscriptions").delete().eq("id", id);
        if (error) throw error;
      },
      async removeEndedBefore(date) {
        const { count, error } = await db.from("push_subscriptions").delete({ count: "exact" }).lt("ticket_end", date);
        if (error) throw error;
        return count ?? 0;
      },
    },
    async send(row, payload) {
      try {
        await webpush.default.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload, {
          vapidDetails: { subject: "mailto:hello@velobahn.app", publicKey: vapid.publicKey, privateKey: vapid.privateKey },
          // Told in the morning; worth showing until the evening.
          TTL: 12 * 3600,
        });
        return { ok: true };
      } catch (caught) {
        const status = (caught as { statusCode?: number }).statusCode;
        return { ok: false, gone: status === 404 || status === 410 };
      }
    },
  };
}

type PushServer = { routes: ReturnType<typeof pushRoutes>; cron: ReturnType<typeof cronRoute> };
let push: Promise<PushServer | null> | undefined;

/** The push routes and the cron, or null without the database or the VAPID keys. One set per server instance, for the day's counts. */
export function pushServer(): Promise<PushServer | null> {
  if (push === undefined) {
    const c = config();
    const vapid = pushKeys();
    const both = (deps: PushDeps): PushServer => ({ routes: pushRoutes(deps), cron: cronRoute(deps) });
    // Development's stand-in, never in a build (as syncServer).
    if (process.env.SYNC_MOCK === "1" && process.env.NODE_ENV === "development") push = import("@/lib/server/push-mock").then((m) => m.mockPushDeps()).then(both);
    else push = c && vapid ? pushDeps(c.url, c.key, vapid).then(both) : Promise.resolve(null);
  }
  return push;
}

// "Report a problem" and the daily usage counts (v0.8.0): the tables reports and daily_counts
// (supabase/migrations), reached as sync's, with the service role. Without the project, neither.

async function reportDeps(url: string, key: string): Promise<ReportDeps> {
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return {
    store: {
      async claim(report, limit) {
        // Counted and kept in one call: the day's reports can't pass the limit together.
        const { data, error } = await db.rpc("report_claim", { p_version: report.version, p_text: report.text, p_search: report.search ?? null, p_limit: limit });
        if (error) throw error;
        return data === true;
      },
    },
  };
}

async function countDeps(url: string, key: string): Promise<CountDeps> {
  const { createClient } = await import("@supabase/supabase-js");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return {
    async add(names, limit) {
      const { error } = await db.rpc("count_add", { p_names: names, p_limit: limit });
      if (error) throw error;
    },
  };
}

const devMock = () => process.env.SYNC_MOCK === "1" && process.env.NODE_ENV === "development";

let report: Promise<ReturnType<typeof reportRoutes> | null> | undefined;

/** The report route, or null without the project. One per server instance, for the IPs' counts. */
export function reportServer(): Promise<ReturnType<typeof reportRoutes> | null> {
  if (report === undefined) {
    const c = config();
    if (devMock()) report = import("@/lib/server/report-mock").then((m) => reportRoutes(m.mockReportDeps()));
    else report = c ? reportDeps(c.url, c.key).then(reportRoutes) : Promise.resolve(null);
  }
  return report;
}

let counts: Promise<CountDeps | null> | undefined;

/** The daily counts' table, or null without the project. */
export function countsStore(): Promise<CountDeps | null> {
  if (counts === undefined) {
    const c = config();
    if (devMock()) counts = import("@/lib/server/report-mock").then((m) => m.mockCountDeps());
    else counts = c ? countDeps(c.url, c.key) : Promise.resolve(null);
  }
  return counts;
}

let countServer: Promise<ReturnType<typeof countRoutes> | null> | undefined;

/** The Start counts' route, or null without the project. One per server instance, for the IPs' counts. */
export function countsServer(): Promise<ReturnType<typeof countRoutes> | null> {
  if (countServer === undefined) countServer = countsStore().then((deps) => (deps ? countRoutes(deps) : null));
  return countServer;
}
