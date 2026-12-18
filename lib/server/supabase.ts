import "server-only";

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
