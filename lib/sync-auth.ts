// The sign-in for sync (v0.6): an email and a 6-digit code, by Supabase Auth (Frankfurt). A code,
// not a link: on an iPhone a link opens Safari, not the app on the home screen. supabase-js is
// loaded only once the rider turns sync on, and keeps its session inside sync's own entry
// (lib/sync-state.ts), never under a key of its own; Sign out removes it with that entry.
//
// For development only (NEXT_PUBLIC_SYNC_MOCK=1 with `next dev`): a stand-in that takes the code
// 123456, with our server's stand-in (lib/server/sync-mock.ts). Never in a build.

import { patchSyncEntry, readSyncEntry } from "./sync-state";
import type { AuthError, SyncAuth } from "./sync-client";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUBLIC_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
export const SYNC_MOCK = process.env.NEXT_PUBLIC_SYNC_MOCK === "1" && process.env.NODE_ENV === "development";

/** Whether this build offers sync: the project is set up (or the development stand-in is on). */
export const syncOffered = SYNC_MOCK || Boolean(URL && PUBLIC_KEY);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const authPart = (): Record<string, string> => {
  const auth = readSyncEntry(localStorage).auth;
  return isRecord(auth) ? (Object.fromEntries(Object.entries(auth).filter(([, v]) => typeof v === "string")) as Record<string, string>) : {};
};

/** Where supabase-js keeps its session: inside sync's entry. */
const sessionStorage = {
  getItem: (key: string) => authPart()[key] ?? null,
  setItem: (key: string, value: string) => void patchSyncEntry(localStorage, { auth: { ...authPart(), [key]: value } }),
  removeItem: (key: string) => {
    const { [key]: _, ...rest } = authPart();
    patchSyncEntry(localStorage, { auth: rest });
  },
};

function errorOf(caught: { status?: number; name?: string; code?: string } | null | undefined, otherwise: AuthError): AuthError {
  if (!caught) return otherwise;
  if (caught.status === 429 || caught.code === "over_email_send_rate_limit" || caught.code === "over_request_rate_limit") return "wait";
  if (caught.name === "AuthRetryableFetchError" || caught.status === 0) return "offline";
  return otherwise;
}

function supabaseAuth(url: string, publicKey: string): SyncAuth {
  let client: Promise<import("@supabase/supabase-js").SupabaseClient> | null = null;
  const get = () =>
    (client ??= import("@supabase/supabase-js").then(({ createClient }) =>
      createClient(url, publicKey, {
        auth: { storage: sessionStorage, storageKey: "session", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
      }),
    ));
  return {
    async sendCode(email) {
      try {
        const { error } = await (await get()).auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
        return error ? { ok: false, error: errorOf(error, "failed") } : { ok: true };
      } catch {
        return { ok: false, error: "offline" };
      }
    },
    async verifyCode(email, code) {
      try {
        const { data, error } = await (await get()).auth.verifyOtp({ email, token: code, type: "email" });
        if (error || !data.user) return { ok: false, error: errorOf(error, "wrong-code") };
        return { ok: true, userId: data.user.id };
      } catch {
        return { ok: false, error: "offline" };
      }
    },
    async token() {
      const { data } = await (await get()).auth.getSession();
      return data.session?.access_token ?? null;
    },
    async signOut() {
      if (!client) return;
      await (await client).auth.signOut({ scope: "local" });
    },
  };
}

/** Development's stand-in: any email, the code 123456. */
function mockAuth(): SyncAuth {
  const idFor = (email: string) => {
    let h = 0;
    for (const c of email.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return `00000000-0000-4000-8000-${h.toString(16).padStart(12, "0")}`;
  };
  return {
    sendCode: async () => ({ ok: true }),
    async verifyCode(email, code) {
      if (code !== "123456") return { ok: false, error: "wrong-code" };
      const userId = idFor(email);
      sessionStorage.setItem("mock", `mock:${userId}`);
      return { ok: true, userId };
    },
    token: async () => authPart().mock ?? null,
    signOut: async () => sessionStorage.removeItem("mock"),
  };
}

/** The sign-in this build uses, or null when it offers no sync. */
export function browserSyncAuth(): SyncAuth | null {
  if (SYNC_MOCK) return mockAuth();
  return URL && PUBLIC_KEY ? supabaseAuth(URL, PUBLIC_KEY) : null;
}
