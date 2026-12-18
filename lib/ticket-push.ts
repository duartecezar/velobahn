// The bike ticket's notifications on the phone (v0.6): "Notify me the day before and on the last
// day" in Settings → My bike ticket. Permission is asked only when the toggle is tapped. An iPhone
// gets notifications only from the app on its Home Screen. Once on, our server keeps this phone's
// push address and the ticket's end date (lib/server/push.ts), and follows the ticket: renewed or
// edited, the date is updated; set to None or its dates cleared, the row is deleted.
//
// Its own key in storage, "bike-project:ticket-push:v1": the push subscription and the end date
// our server has, so the toggle shows on and a change can be sent without asking the browser.

import { isInstalled, isIos } from "./pwa";

export const TICKET_PUSH_KEY = "bike-project:ticket-push:v1";

/** What our server has for this phone. */
export interface TicketPushRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
  ticketEnd: string;
}

/** A push subscription as the browser gives it (PushSubscription.toJSON). */
export interface Subscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The browser, or stand-ins in the tests. */
export interface TicketPushEnv {
  storage: Store;
  ios: boolean;
  /** Opened from the Home Screen. */
  standalone: boolean;
  /** Service worker, push and notifications all there. */
  supported: boolean;
  permission(): NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  /** This phone's push subscription with our server's key, new or the one it has; null if none can be made. */
  subscribe(publicKey: string): Promise<Subscription | null>;
  unsubscribe(): Promise<void>;
  fetch: Fetch;
}

export type TurnOnResult = { ok: true } | { ok: false; why: "not-installed" | "denied" | "failed" };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function readTicketPush(storage: Pick<Storage, "getItem">): TicketPushRecord | null {
  try {
    const v: unknown = JSON.parse(storage.getItem(TICKET_PUSH_KEY) ?? "null");
    if (!isRecord(v)) return null;
    const { endpoint, p256dh, auth, ticketEnd } = v;
    return typeof endpoint === "string" && typeof p256dh === "string" && typeof auth === "string" && typeof ticketEnd === "string" ? { endpoint, p256dh, auth, ticketEnd } : null;
  } catch {
    return null;
  }
}

/** What a ticket change means for our server's row: a new date, deleted, or nothing. */
export function ticketPushChange(record: TicketPushRecord | null, ticketTo: string | undefined): "delete" | { put: string } | null {
  if (!record) return null;
  if (!ticketTo) return "delete";
  return ticketTo === record.ticketEnd ? null : { put: ticketTo };
}

const subscriptionOf = (r: TicketPushRecord): Subscription => ({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } });

export function createTicketPush(env: TicketPushEnv) {
  const { storage } = env;
  let pending = Promise.resolve();

  // A late renewal must finish before the subsequent change or deletion reaches the server.
  function inOrder<T>(action: () => Promise<T>): Promise<T> {
    const next = pending.then(action);
    pending = next.then(() => {}, () => {});
    return next;
  }

  function save(record: TicketPushRecord | null) {
    try {
      if (record) storage.setItem(TICKET_PUSH_KEY, JSON.stringify(record));
      else storage.removeItem(TICKET_PUSH_KEY);
    } catch {
      // Storage blocked: the toggle shows off next time.
    }
  }

  async function publicKey(): Promise<string | null> {
    try {
      const res = await env.fetch("/api/push");
      if (!res.ok) return null;
      const { publicKey: key } = (await res.json()) as { publicKey?: unknown };
      return typeof key === "string" && key !== "" ? key : null;
    } catch {
      return null;
    }
  }

  async function put(subscription: Subscription, ticketEnd: string): Promise<boolean> {
    try {
      const res = await env.fetch("/api/push", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ subscription, ticketEnd }) });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function remove(endpoint: string): Promise<void> {
    try {
      await env.fetch("/api/push", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint }) });
    } catch {
      // Offline: the cron deletes the row a day after the ticket ends.
    }
  }

  async function turnOff(): Promise<void> {
    const record = readTicketPush(storage);
    save(null);
    if (record) await remove(record.endpoint);
    try {
      await env.unsubscribe();
    } catch {
      // Gone with the row when online; otherwise the cron eventually removes it.
    }
  }

  return {
    /** Whether to show the toggle: our server sends them, and this phone can get them (an iPhone in Safari too, to say how). */
    async offered(): Promise<boolean> {
      if (!env.supported && !(env.ios && !env.standalone)) return false;
      return (await publicKey()) !== null;
    },

    isOn: () => readTicketPush(storage) !== null,

    /** The toggle tapped on: permission asked now, then the subscription and the end date sent. */
    async turnOn(ticketEnd: string): Promise<TurnOnResult> {
      if (env.ios && !env.standalone) return { ok: false, why: "not-installed" };
      if (!env.supported) return { ok: false, why: "failed" };
      const permission = env.permission();
      if (permission === "denied") return { ok: false, why: "denied" };
      // Permission must still be requested synchronously from the rider's tap.
      const asked = permission === "granted" ? Promise.resolve(permission) : env.requestPermission();
      return inOrder(async (): Promise<TurnOnResult> => {
        if (await asked !== "granted") return { ok: false, why: "denied" };
        const key = await publicKey();
        if (!key) return { ok: false, why: "failed" };
        let subscription: Subscription | null = null;
        try {
          subscription = await env.subscribe(key);
        } catch {
          subscription = null;
        }
        if (!subscription || !(await put(subscription, ticketEnd))) return { ok: false, why: "failed" };
        save({ endpoint: subscription.endpoint, p256dh: subscription.keys.p256dh, auth: subscription.keys.auth, ticketEnd });
        return { ok: true };
      });
    },

    /** The toggle tapped off: the row deleted, the subscription dropped. */
    turnOff: () => inOrder(turnOff),

    /** The ticket's end date changed here or by sync: our server's row follows it. */
    follow(ticketTo: string | undefined): Promise<void> {
      return inOrder(async () => {
        const record = readTicketPush(storage);
        const change = ticketPushChange(record, ticketTo);
        if (!record || !change) return;
        if (change === "delete") {
          await turnOff();
        } else if (await put(subscriptionOf(record), change.put)) save({ ...record, ticketEnd: change.put });
      });
    },
  };
}

export type TicketPush = ReturnType<typeof createTicketPush>;

/** A key in base64url as the bytes PushManager wants. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** The service worker (public/sw.js): registered now if it isn't yet (a development server doesn't). */
async function worker(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (!existing) await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  return navigator.serviceWorker.ready;
}

let shared: TicketPush | null = null;

/** This browser's, made once; null on the server. */
export function ticketPush(): TicketPush | null {
  if (typeof window === "undefined") return null;
  shared ??= createTicketPush({
    storage: window.localStorage,
    ios: isIos(navigator.userAgent, navigator.maxTouchPoints ?? 0),
    standalone: isInstalled(),
    supported: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
    permission: () => Notification.permission,
    requestPermission: () => Notification.requestPermission(),
    async subscribe(publicKey) {
      const registration = await worker();
      const subscription =
        (await registration.pushManager.getSubscription()) ?? (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const json = subscription.toJSON();
      return json.endpoint && json.keys?.p256dh && json.keys.auth ? { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } } : null;
    },
    async unsubscribe() {
      const registration = await navigator.serviceWorker.getRegistration("/");
      await (await registration?.pushManager.getSubscription())?.unsubscribe();
    },
    fetch: (url, init) => window.fetch(url, init),
  });
  return shared;
}
