import "server-only";

import type { StoredBlob, SyncDeps } from "@/lib/server/sync";

// Development's stand-in for Supabase (SYNC_MOCK=1 with `next dev` only; lib/server/supabase.ts):
// tokens "mock:<id>" from the app's stand-in sign-in, copies kept in this server's memory.

const rows = new Map<string, StoredBlob>();

export const mockDeps: SyncDeps = {
  auth: {
    user: async (token) => (token.startsWith("mock:") && token.length > 5 ? { id: token.slice(5) } : null),
    deleteUser: async (id) => void rows.delete(id),
  },
  store: {
    get: async (id) => rows.get(id) ?? null,
    async put(id, blob, ifVersion) {
      if ((rows.get(id)?.version ?? 0) !== ifVersion) return null;
      rows.set(id, { ...blob, version: ifVersion + 1, updatedAt: new Date().toISOString() });
      return ifVersion + 1;
    },
    remove: async (id) => void rows.delete(id),
  },
};
