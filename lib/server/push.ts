import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { addDays, berlinDate, dayText } from "@/lib/bike-ticket";
import { error } from "@/lib/server/api-response";
import { isCalendarDate } from "@/lib/settings";

// The bike ticket's notifications on our server (v0.6). No account: a phone that turns them on
// gives its push address (endpoint), the address's two keys and its ticket's end date; nothing
// else is kept, not even an IP. Each morning a Vercel Cron calls the cron route, which tells the
// phones whose ticket ends tomorrow or today (Berlin's calendar), once per phone and day. The table
// and the push service are passed in: Supabase and web-push on Vercel (lib/server/supabase.ts),
// stand-ins in the tests.

/** Changes (PUT, DELETE) per IP and UTC day, counted on this server: no IP is stored. */
export const PUSH_WRITES_PER_IP = 30;
/** An end date further off than this isn't a bike ticket's. */
const MAX_DAYS_AHEAD = 400;
const MAX_ENDPOINT_CHARS = 1000;
/** Where a notification opens the app: Settings at My bike ticket (lib/pwa.ts). */
export const TICKET_URL = "/?settings=ticket";

export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushRow extends PushSubscriptionKeys {
  id: string;
  ticketEnd: string;
}

export interface PushDeps {
  /** The VAPID public key, for subscribing; null without the project's keys. */
  publicKey: string | null;
  /** The cron's secret (CRON_SECRET); null: the cron route never opens. */
  cronSecret: string | null;
  store: {
    /** By endpoint: new, or its keys and date changed; the day's reminder guard stays. */
    upsert(subscription: PushSubscriptionKeys, ticketEnd: string): Promise<void>;
    remove(endpoint: string): Promise<void>;
    /** Those ending today or tomorrow not yet told today, marked told in the same step: a second run finds none. */
    claimDue(today: string, tomorrow: string): Promise<PushRow[]>;
    removeById(id: string): Promise<void>;
    /** Tickets ended before this date; how many. */
    removeEndedBefore(date: string): Promise<number>;
  };
  /** One notification; gone: the push service no longer knows the address (404, 410). */
  send(row: PushRow, payload: string): Promise<{ ok: true } | { ok: false; gone: boolean }>;
  now?: () => number;
}

/**
 * The push services browsers use (Google, Apple, Mozilla, Microsoft). Only these: the cron posts to
 * each saved address, so an address anywhere else could make our server call it.
 */
function isPushService(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname;
  return (
    host === "fcm.googleapis.com" ||
    host === "web.push.apple.com" ||
    host.endsWith(".push.apple.com") ||
    host.endsWith(".push.services.mozilla.com") ||
    host.endsWith(".notify.windows.com")
  );
}

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;
/** The P-256 public key (65 bytes) and the 16-byte secret, in base64url. */
const isKey = (v: unknown, min: number, max: number): v is string => typeof v === "string" && v.length >= min && v.length <= max && BASE64URL.test(v);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The phone's IP as Vercel passes it: the first in x-forwarded-for. */
function ipOf(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Berlin's today and tomorrow, as calendar dates. */
export function ticketPushDays(nowMs: number): { today: string; tomorrow: string } {
  const today = berlinDate(nowMs);
  return { today, tomorrow: addDays(today, 1) };
}

/** What a phone is told, or null when its ticket doesn't end today or tomorrow. */
export function ticketMessage(ticketEnd: string, days: { today: string; tomorrow: string }): string | null {
  if (ticketEnd === days.tomorrow) return `Your bike ticket ends tomorrow (${dayText(ticketEnd)}).`;
  if (ticketEnd === days.today) return "Your bike ticket ends today. Bought a new one? Open Velobahn to renew.";
  return null;
}

export function pushRoutes(deps: PushDeps) {
  const now = deps.now ?? Date.now;
  let day = "";
  const writes = new Map<string, number>();

  /** Counts one change; false once the IP has made the day's. */
  function allowed(request: Request): boolean {
    const today = new Date(now()).toISOString().slice(0, 10);
    if (today !== day) {
      day = today;
      writes.clear();
    }
    const ip = ipOf(request);
    const count = writes.get(ip) ?? 0;
    if (count >= PUSH_WRITES_PER_IP) return false;
    writes.set(ip, count + 1);
    return true;
  }

  const unavailable = () => error(503, "unavailable", "notifications aren't set up on this server");
  const limited = () => error(429, "rate_limited", "too many changes today");

  async function json(request: Request): Promise<Record<string, unknown> | null> {
    try {
      const text = await request.text();
      if (text.length > 4000) return null;
      const body: unknown = JSON.parse(text);
      return isRecord(body) ? body : null;
    } catch {
      return null;
    }
  }

  return {
    /** GET /api/push: the public key a phone subscribes with. */
    async GET(): Promise<Response> {
      if (!deps.publicKey) return unavailable();
      return NextResponse.json({ publicKey: deps.publicKey });
    },

    /** PUT /api/push {subscription, ticketEnd}: kept by endpoint, its end date new or changed. */
    async PUT(request: Request): Promise<Response> {
      if (!deps.publicKey) return unavailable();
      if (!allowed(request)) return limited();
      const body = await json(request);
      const sub = isRecord(body?.subscription) ? body.subscription : null;
      const keys = isRecord(sub?.keys) ? sub.keys : null;
      const endpoint = sub?.endpoint;
      const ticketEnd = body?.ticketEnd;
      const today = berlinDate(now());
      if (
        typeof endpoint !== "string" ||
        endpoint.length > MAX_ENDPOINT_CHARS ||
        !isPushService(endpoint) ||
        !isKey(keys?.p256dh, 86, 88) ||
        !isKey(keys?.auth, 22, 24) ||
        !isCalendarDate(ticketEnd) ||
        ticketEnd < addDays(today, -1) ||
        ticketEnd > addDays(today, MAX_DAYS_AHEAD)
      ) {
        return error(400, "bad_request", "a push service's subscription and the ticket's end date (YYYY-MM-DD)");
      }
      await deps.store.upsert({ endpoint, p256dh: keys!.p256dh as string, auth: keys!.auth as string }, ticketEnd);
      return NextResponse.json({ ok: true });
    },

    /** DELETE /api/push {endpoint}: notifications off, the ticket gone or its dates cleared. */
    async DELETE(request: Request): Promise<Response> {
      if (!deps.publicKey) return unavailable();
      if (!allowed(request)) return limited();
      const body = await json(request);
      if (typeof body?.endpoint !== "string" || body.endpoint.length > MAX_ENDPOINT_CHARS) return error(400, "bad_request", "the subscription's endpoint");
      await deps.store.remove(body.endpoint);
      return NextResponse.json({ ok: true });
    },
  };
}

export function cronRoute(deps: PushDeps) {
  const now = deps.now ?? Date.now;
  // Equal-length digests let the constant-time comparison handle every supplied header.
  const digest = (text: string) => createHash("sha256").update(text).digest();
  const expected = digest(`Bearer ${deps.cronSecret ?? ""}`);
  return {
    /** GET /api/cron/ticket-push, from Vercel Cron with its secret: this morning's notifications. */
    async GET(request: Request): Promise<Response> {
      if (!deps.cronSecret || !timingSafeEqual(expected, digest(request.headers.get("authorization") ?? ""))) return error(401, "unauthorized", "the cron's secret");
      const days = ticketPushDays(now());
      // More than a day past its end: no one to tell.
      const ended = await deps.store.removeEndedBefore(addDays(days.today, -1));
      let sent = 0;
      let gone = 0;
      let failed = 0;
      for (const row of await deps.store.claimDue(days.today, days.tomorrow)) {
        const body = ticketMessage(row.ticketEnd, days);
        if (!body) continue;
        const result = await deps.send(row, JSON.stringify({ title: "Velobahn", body, url: TICKET_URL }));
        if (result.ok) sent++;
        else if (result.gone) {
          gone++;
          await deps.store.removeById(row.id);
        } else failed++;
      }
      return NextResponse.json({ sent, gone, failed, ended });
    },
  };
}

/** Without the project's keys: no notifications, and the routes say so. */
export const pushNotConfigured = () => error(503, "unavailable", "notifications aren't set up on this server");
