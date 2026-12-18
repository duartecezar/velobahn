import "server-only";

import { NextResponse } from "next/server";
import type { SyncGetResponse, SyncPutResponse } from "@/lib/contract";
import { error } from "@/lib/server/api-response";

// Our server's side of sync (v0.6): it keeps one locked copy per account and can't read it. Each
// request carries the sign-in's token; the account is the one the sign-in service says it belongs
// to, never one named in the request. The store and the sign-in are passed in: Supabase on Vercel
// (lib/server/supabase.ts), stand-ins in the tests.

/** The largest copy kept: 5 MB of locked bytes. */
export const MAX_BLOB_BYTES = 5_000_000;
/** A put's body at most: the bytes in base64, with room for the rest. */
const MAX_BODY_CHARS = 7_000_000;
/** Per account and day (UTC): counted on this server first, then in the database, which every instance shares. */
export const SYNC_LIMITS = { get: 1000, put: 300 } as const;

export interface StoredBlob {
  version: number;
  iv: string;
  ciphertext: string;
  size: number;
  updatedAt: string;
}

export interface SyncDeps {
  auth: {
    /** The account a token belongs to, or null for none (expired, forged, deleted). */
    user(token: string): Promise<{ id: string } | null>;
    /** The account gone from the sign-in, its copy with it. */
    deleteUser(id: string): Promise<void>;
  };
  store: {
    /** Counts the fetch; "limited" once the account is over `limit` today (UTC). */
    get(userId: string, limit: number): Promise<StoredBlob | null | "limited">;
    /** Counts the put, as get. The new version, or null when `ifVersion` isn't the copy's version (0: there is none). */
    put(userId: string, blob: Pick<StoredBlob, "iv" | "ciphertext" | "size">, ifVersion: number, limit: number): Promise<number | null | "limited">;
    remove(userId: string): Promise<void>;
  };
  now?: () => number;
}

/** One character class, no groups: safe on megabytes of text. */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** How many bytes base64 text holds, or null if it isn't base64. Counted, not decoded. */
function base64Bytes(text: unknown): number | null {
  if (typeof text !== "string" || text.length % 4 !== 0 || !BASE64.test(text)) return null;
  return (text.length / 4) * 3 - (text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0);
}

function bearer(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match ? match[1] : null;
}

export function syncRoutes(deps: SyncDeps) {
  const now = deps.now ?? Date.now;
  let day = "";
  const counts = new Map<string, { get: number; put: number }>();

  /** Counts one; false once the account has used the day's. A cheap first gate: the database's count is the one that holds. */
  function allowed(userId: string, kind: "get" | "put"): boolean {
    const today = new Date(now()).toISOString().slice(0, 10);
    if (today !== day) {
      day = today;
      counts.clear();
    }
    const count = counts.get(userId) ?? { get: 0, put: 0 };
    if (count[kind] >= SYNC_LIMITS[kind]) return false;
    count[kind]++;
    counts.set(userId, count);
    return true;
  }

  async function account(request: Request): Promise<string | null> {
    const token = bearer(request);
    if (!token) return null;
    try {
      return (await deps.auth.user(token))?.id ?? null;
    } catch {
      return null;
    }
  }

  const unauthorized = () => error(401, "unauthorized", "sign in first");
  const limited = () => error(429, "rate_limited", "too many sync requests today");

  return {
    async GET(request: Request): Promise<Response> {
      const userId = await account(request);
      if (!userId) return unauthorized();
      if (!allowed(userId, "get")) return limited();
      const row = await deps.store.get(userId, SYNC_LIMITS.get);
      if (row === "limited") return limited();
      return NextResponse.json<SyncGetResponse>({ blob: row && { version: row.version, iv: row.iv, ciphertext: row.ciphertext, updatedAt: row.updatedAt } });
    },

    async PUT(request: Request): Promise<Response> {
      const userId = await account(request);
      if (!userId) return unauthorized();
      if (!allowed(userId, "put")) return limited();
      if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_CHARS) return error(413, "too_large", "at most 5 MB");
      const text = await request.text();
      if (text.length > MAX_BODY_CHARS) return error(413, "too_large", "at most 5 MB");
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(text);
      } catch {
        return error(400, "bad_request", "not JSON");
      }
      const { ifVersion, iv, ciphertext } = body ?? {};
      const size = base64Bytes(ciphertext);
      if (typeof ifVersion !== "number" || !Number.isSafeInteger(ifVersion) || ifVersion < 0 || base64Bytes(iv) !== 12 || !size) {
        return error(400, "bad_request", "ifVersion, a 12-byte iv and the ciphertext, in base64");
      }
      if (size > MAX_BLOB_BYTES) return error(413, "too_large", "at most 5 MB");
      const version = await deps.store.put(userId, { iv: iv as string, ciphertext: ciphertext as string, size }, ifVersion, SYNC_LIMITS.put);
      if (version === "limited") return limited();
      if (version === null) return error(409, "conflict", "the copy changed: fetch, merge and put again");
      return NextResponse.json<SyncPutResponse>({ version });
    },

    /** DELETE /api/sync/account: the copy, then the account itself. */
    async DELETE(request: Request): Promise<Response> {
      const userId = await account(request);
      if (!userId) return unauthorized();
      await deps.store.remove(userId);
      await deps.auth.deleteUser(userId);
      return NextResponse.json({ deleted: true });
    },
  };
}

/** Without the project's settings (a laptop, a preview): sync isn't offered, and the routes say so. */
export const notConfigured = () => error(503, "unavailable", "sync isn't set up on this server");
