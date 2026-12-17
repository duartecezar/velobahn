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
      async get(userId) {
        const { data, error } = await db.from("sync_blobs").select("version, iv, ciphertext, size, updated_at").eq("user_id", userId).maybeSingle();
        if (error) throw error;
        return data && { version: Number(data.version), iv: data.iv, ciphertext: data.ciphertext, size: data.size, updatedAt: new Date(data.updated_at).toISOString() };
      },
      async put(userId, blob, ifVersion) {
        // In one statement in the database (sync_put): two phones can't both win the same version.
        const { data, error } = await db.rpc("sync_put", { p_user: userId, p_if_version: ifVersion, p_iv: blob.iv, p_ciphertext: blob.ciphertext, p_size: blob.size });
        if (error) throw error;
        return data === null ? null : Number(data);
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
