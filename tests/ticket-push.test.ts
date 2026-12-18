// The bike ticket's notifications on the phone (lib/ticket-push.ts, v0.6): the toggle asks for
// permission only when tapped; an iPhone must have the app on its Home Screen; a refusal is said
// so; once on, the server's row follows the ticket (renewed: updated; None or no dates: deleted).
// The browser and our server are stand-ins. Made-up push address.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTicketPush, ticketPushChange, TICKET_PUSH_KEY, type TicketPushEnv } from "../lib/ticket-push";

const SUB = { endpoint: "https://fcm.googleapis.com/fcm/send/device-1", keys: { p256dh: "B" + "a".repeat(86), auth: "c".repeat(22) } };

function phone(over: Partial<TicketPushEnv> = {}, server = { offered: true, up: true }) {
  const data = new Map<string, string>();
  const calls: string[] = [];
  let permission: NotificationPermission = "default";
  let answer: NotificationPermission = "granted";
  let unsubscribed = 0;
  const env: TicketPushEnv = {
    storage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) },
    ios: false,
    standalone: false,
    supported: true,
    permission: () => permission,
    requestPermission: async () => {
      calls.push("ask");
      permission = answer;
      return answer;
    },
    subscribe: async (key) => (calls.push(`subscribe ${key}`), SUB),
    unsubscribe: async () => void unsubscribed++,
    fetch: async (url, init = {}) => {
      const method = init.method ?? "GET";
      calls.push(`${method} ${url}${init.body ? ` ${init.body}` : ""}`);
      if (!server.up) throw new TypeError("Failed to fetch");
      if (!server.offered) return new Response("{}", { status: 503 });
      return method === "GET" ? Response.json({ publicKey: "BKEY" }) : Response.json({ ok: true });
    },
    ...over,
  };
  return {
    push: createTicketPush(env),
    data,
    calls,
    server,
    setAnswer: (a: NotificationPermission) => (answer = a),
    setPermission: (p: NotificationPermission) => (permission = p),
    unsubscribed: () => unsubscribed,
  };
}

test("offered: when our server sends notifications and the phone can get them; an iPhone in the browser too, to say how", async () => {
  assert.equal(await phone().push.offered(), true);
  assert.equal(await phone({ supported: false }).push.offered(), false, "a browser without push");
  assert.equal(await phone({ ios: true, standalone: false, supported: false }).push.offered(), true, "iPhone in Safari: shown, to say how");
  assert.equal(await phone({}, { offered: false, up: true }).push.offered(), false);
  assert.equal(await phone({}, { offered: true, up: false }).push.offered(), false, "offline: not shown");
});

test("on: permission asked only on the tap, then the subscription and the end date go to our server", async () => {
  const p = phone();
  await p.push.offered();
  assert.ok(!p.calls.includes("ask"), "not asked before the tap");
  assert.equal(p.push.isOn(), false);
  assert.deepEqual(await p.push.turnOn("2027-01-15"), { ok: true });
  assert.deepEqual(p.calls.filter((c) => !c.startsWith("GET")), [
    "ask",
    "subscribe BKEY",
    `PUT /api/push ${JSON.stringify({ subscription: SUB, ticketEnd: "2027-01-15" })}`,
  ]);
  assert.equal(p.push.isOn(), true);
  assert.equal(JSON.parse(p.data.get(TICKET_PUSH_KEY)!).ticketEnd, "2027-01-15");
});

test("an iPhone in the browser: not asked, stays off, says to add the app to the Home Screen", async () => {
  const p = phone({ ios: true, standalone: false, supported: false });
  assert.deepEqual(await p.push.turnOn("2027-01-15"), { ok: false, why: "not-installed" });
  assert.deepEqual(p.calls, []);
  assert.equal(p.push.isOn(), false);
  // On the Home Screen, it works as anywhere.
  assert.deepEqual(await phone({ ios: true, standalone: true }).push.turnOn("2027-01-15"), { ok: true });
});

test("refused, now or before: stays off and says where to turn them on; refused before, not asked again", async () => {
  const p = phone();
  p.setAnswer("denied");
  assert.deepEqual(await p.push.turnOn("2027-01-15"), { ok: false, why: "denied" });
  assert.equal(p.push.isOn(), false);
  const before = phone();
  before.setPermission("denied");
  assert.deepEqual(await before.push.turnOn("2027-01-15"), { ok: false, why: "denied" });
  assert.ok(!before.calls.includes("ask"));
  // Closed without answering: off, nothing sent.
  const later = phone();
  later.setAnswer("default");
  assert.deepEqual(await later.push.turnOn("2027-01-15"), { ok: false, why: "denied" });
  assert.ok(!later.calls.some((c) => c.startsWith("PUT")));
});

test("no connection, or our server refusing: off, nothing kept here", async () => {
  const p = phone({}, { offered: true, up: false });
  assert.deepEqual(await p.push.turnOn("2027-01-15"), { ok: false, why: "failed" });
  assert.equal(p.push.isOn(), false);
});

test("off: the row deleted and the subscription dropped", async () => {
  const p = phone();
  await p.push.turnOn("2027-01-15");
  await p.push.turnOff();
  assert.equal(p.calls.at(-1), `DELETE /api/push ${JSON.stringify({ endpoint: SUB.endpoint })}`);
  assert.equal(p.push.isOn(), false);
  assert.equal(p.unsubscribed(), 1);
});

test("the ticket changed: renewed, the row updated; set to None or its dates cleared, the row deleted", async () => {
  const p = phone();
  await p.push.turnOn("2027-01-15");
  await p.push.follow("2027-02-14");
  assert.equal(p.calls.at(-1), `PUT /api/push ${JSON.stringify({ subscription: SUB, ticketEnd: "2027-02-14" })}`);
  const sent = p.calls.length;
  await p.push.follow("2027-02-14");
  assert.equal(p.calls.length, sent, "the same date: nothing sent");
  await p.push.follow(undefined);
  assert.equal(p.calls.at(-1), `DELETE /api/push ${JSON.stringify({ endpoint: SUB.endpoint })}`);
  assert.equal(p.push.isOn(), false);
  // Off: a ticket change sends nothing.
  const off = phone();
  await off.push.follow("2027-03-01");
  assert.deepEqual(off.calls, []);
});

test("what a ticket change means for the row", () => {
  const on = { endpoint: SUB.endpoint, p256dh: SUB.keys.p256dh, auth: SUB.keys.auth, ticketEnd: "2027-01-15" };
  assert.equal(ticketPushChange(null, "2027-01-15"), null);
  assert.equal(ticketPushChange(on, "2027-01-15"), null);
  assert.deepEqual(ticketPushChange(on, "2027-02-14"), { put: "2027-02-14" });
  assert.equal(ticketPushChange(on, undefined), "delete");
});

test("Settings' None and cleared dates leave no end date, so the row is deleted", async () => {
  const { withoutTicket, withTicketDates } = await import("../lib/bike-ticket");
  const { DEFAULT_SETTINGS, parseSettings } = await import("../lib/settings");
  const ticket = { ...DEFAULT_SETTINGS, ticket: "AB" as const, ticketFrom: "2026-12-16", ticketTo: "2027-01-15" };
  const record = { endpoint: SUB.endpoint, p256dh: SUB.keys.p256dh, auth: SUB.keys.auth, ticketEnd: "2027-01-15" };
  assert.equal(ticketPushChange(record, parseSettings(withoutTicket(ticket)).ticketTo), "delete");
  assert.equal(ticketPushChange(record, parseSettings(withTicketDates(ticket, { to: "" }, Date.parse("2026-12-18T09:00:00Z"))).ticketTo), "delete");
});

test("clearing a ticket waits for a pending renewal so it cannot recreate the row", async () => {
  let release!: () => void;
  let started!: () => void;
  const pending = new Promise<void>((done) => (release = done));
  const entered = new Promise<void>((done) => (started = done));
  let row: string | null = null;
  const p = phone({ fetch: async (_url, init = {}) => {
    if (!init.method) return Response.json({ publicKey: "BKEY" });
    if (init.method === "PUT") {
      const { ticketEnd } = JSON.parse(String(init.body));
      if (ticketEnd === "2027-02-14") { started(); await pending; }
      row = ticketEnd;
    } else row = null;
    return Response.json({ ok: true });
  } });
  await p.push.turnOn("2027-01-15");
  const renewal = p.push.follow("2027-02-14");
  await entered;
  const cleared = p.push.follow(undefined);
  release();
  await Promise.all([renewal, cleared]);
  assert.equal(row, null);
  assert.equal(p.push.isOn(), false);
});

test("clearing a ticket offline also unsubscribes so its old reminder cannot arrive", async () => {
  const p = phone();
  await p.push.turnOn("2027-01-15");
  p.server.up = false;
  await p.push.follow(undefined);
  assert.equal(p.unsubscribed(), 1);
  assert.equal(p.push.isOn(), false);
});
