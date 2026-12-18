import "server-only";

import type { StoredBlob, SyncDeps } from "@/lib/server/sync";

// Development's stand-in for Supabase (SYNC_MOCK=1 with `next dev` only; lib/server/supabase.ts):
// tokens "mock:<id>" from the app's stand-in sign-in, copies kept in this server's memory.

const rows = new Map<string, StoredBlob>();
const used = new Map<string, number>();
/** As the database counts: per account, kind and day (UTC). */
function counted(kind: string, id: string, limit: number): boolean {
  const key = `${kind}:${id}:${new Date().toISOString().slice(0, 10)}`;
  used.set(key, (used.get(key) ?? 0) + 1);
  return used.get(key)! <= limit;
}

export const mockDeps: SyncDeps = {
  auth: {
    user: async (token) => (token.startsWith("mock:") && token.length > 5 ? { id: token.slice(5) } : null),
    deleteUser: async (id) => void rows.delete(id),
  },
  store: {
    get: async (id, limit) => (counted("get", id, limit) ? (rows.get(id) ?? null) : "limited"),
    async put(id, blob, ifVersion, limit) {
      if (!counted("put", id, limit)) return "limited";
      if ((rows.get(id)?.version ?? 0) !== ifVersion) return null;
      rows.set(id, { ...blob, version: ifVersion + 1, updatedAt: new Date().toISOString() });
      return ifVersion + 1;
    },
    remove: async (id) => void rows.delete(id),
  },
};
