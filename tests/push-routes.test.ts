// The bike ticket's notifications on our server (v0.6): /api/push keeps a phone's push address and
// its ticket's end date (no account, nothing else), 30 changes a day per IP; the daily cron sends
// "ends tomorrow" and "ends today" by Berlin's calendar, once per phone and day, and forgets phones
// the push service no longer knows and tickets ended over a day ago. Stand-ins for the table and
// the push service. Made-up endpoints and keys.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";

const { pushRoutes, cronRoute, ticketPushDays, ticketMessage, PUSH_WRITES_PER_IP } = await import("../lib/server/push");

test("the cron compares credentials with the constant-time primitive", async (t) => {
  const compare = crypto.timingSafeEqual;
  const checked: number[] = [];
  t.mock.method(crypto, "timingSafeEqual", (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => {
    assert.equal(a.byteLength, b.byteLength);
    checked.push(a.byteLength);
    return compare(a, b);
  });
  syncBuiltinESMExports();
  try {
    const s = setup();
    for (const header of ["Bearer cron-secret", "Bearer cron-secrex", "Bearer x", null]) {
      assert.equal((await s.runCron(header)).status, header === "Bearer cron-secret" ? 200 : 401);
    }
    assert.equal(checked.length, 4);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

const P256DH = "B" + "a".repeat(86);
const AUTH = "c".repeat(22);
const endpoint = (n: number | string) => `https://fcm.googleapis.com/fcm/send/device-${n}`;
const body = (n: number | string, ticketEnd: string) => ({ subscription: { endpoint: endpoint(n), keys: { p256dh: P256DH, auth: AUTH } }, ticketEnd });

type Row = { id: string; endpoint: string; p256dh: string; auth: string; ticketEnd: string; lastSentOn: string | null };

function setup(nowIso = "2026-12-18T09:00:00Z", { secret = "cron-secret" as string | null, publicKey = "BPUBLIC" as string | null } = {}) {
  let now = Date.parse(nowIso);
  const rows = new Map<string, Row>();
  const sent: { endpoint: string; payload: { title: string; body: string; url: string } }[] = [];
  const answers = new Map<string, "gone" | "failed">();
  let ids = 0;
  const deps = {
    publicKey,
    cronSecret: secret,
    now: () => now,
    store: {
      async upsert(sub: { endpoint: string; p256dh: string; auth: string }, ticketEnd: string) {
        const row = rows.get(sub.endpoint);
        rows.set(sub.endpoint, { id: row?.id ?? `r${++ids}`, ...sub, ticketEnd, lastSentOn: row && row.ticketEnd === ticketEnd ? row.lastSentOn : null });
      },
      async remove(ep: string) {
        rows.delete(ep);
      },
      // As the table's push_claim does it: due, not sent today, marked sent in the same step.
      async claimDue(today: string, tomorrow: string) {
        const due = [...rows.values()].filter((r) => (r.ticketEnd === today || r.ticketEnd === tomorrow) && r.lastSentOn !== today);
        for (const r of due) r.lastSentOn = today;
        return due.map(({ lastSentOn: _, ...r }) => r);
      },
      async removeById(id: string) {
        for (const [ep, r] of rows) if (r.id === id) rows.delete(ep);
      },
      async removeEndedBefore(date: string) {
        let n = 0;
        for (const [ep, r] of rows) if (r.ticketEnd < date) (rows.delete(ep), n++);
        return n;
      },
    },
    async send(row: { endpoint: string }, payload: string) {
      const answer = answers.get(row.endpoint);
      if (answer === "gone") return { ok: false as const, gone: true };
      if (answer === "failed") return { ok: false as const, gone: false };
      sent.push({ endpoint: row.endpoint, payload: JSON.parse(payload) });
      return { ok: true as const };
    },
  };
  const routes = pushRoutes(deps);
  const cron = cronRoute(deps);
  const call = (method: string, data?: unknown, ip = "203.0.113.7") =>
    new Request("http://localhost/api/push", {
      method,
      headers: { "x-forwarded-for": `${ip}, 10.0.0.1`, ...(data !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(data !== undefined ? { body: typeof data === "string" ? data : JSON.stringify(data) } : {}),
    });
  const runCron = (auth: string | null = "Bearer cron-secret") => cron.GET(new Request("http://localhost/api/cron/ticket-push", { headers: auth ? { authorization: auth } : {} }));
  return { routes, rows, sent, answers, call, runCron, at: (iso: string) => (now = Date.parse(iso)), advance: (ms: number) => (now += ms) };
}

test("the public key, for subscribing; without the project's keys, 503 and no notifications offered", async () => {
  const s = setup();
  assert.deepEqual(await (await s.routes.GET()).json(), { publicKey: "BPUBLIC" });
  const none = setup(undefined, { publicKey: null });
  assert.equal((await none.routes.GET()).status, 503);
  assert.equal((await none.routes.PUT(none.call("PUT", body(1, "2027-01-15")))).status, 503);
});

test("PUT keeps the push address, its keys and the end date, by address; again, the date changes; DELETE forgets it", async () => {
  const s = setup();
  assert.equal((await s.routes.PUT(s.call("PUT", body(1, "2027-01-15")))).status, 200);
  assert.deepEqual(Object.keys(s.rows.get(endpoint(1))!).sort(), ["auth", "endpoint", "id", "lastSentOn", "p256dh", "ticketEnd"]);
  assert.equal((await s.routes.PUT(s.call("PUT", body(1, "2027-02-15")))).status, 200);
  assert.equal(s.rows.size, 1);
  assert.equal(s.rows.get(endpoint(1))!.ticketEnd, "2027-02-15");
  assert.equal((await s.routes.DELETE(s.call("DELETE", { endpoint: endpoint(1) }))).status, 200);
  assert.equal(s.rows.size, 0);
});

test("what a PUT must hold: a push service's https address, its keys, a real date not long past or far off", async () => {
  const s = setup();
  const bad = [
    "not json",
    {},
    { ...body(1, "2027-01-15"), subscription: { endpoint: "http://fcm.googleapis.com/fcm/send/x", keys: { p256dh: P256DH, auth: AUTH } } },
    { ...body(1, "2027-01-15"), subscription: { endpoint: "https://internal.example.com/hook", keys: { p256dh: P256DH, auth: AUTH } } },
    { ...body(1, "2027-01-15"), subscription: { endpoint: endpoint(1), keys: { p256dh: "short", auth: AUTH } } },
    { ...body(1, "2027-01-15"), subscription: { endpoint: endpoint(1), keys: { p256dh: P256DH } } },
    body(1, "2027-02-30"),
    body(1, "15.01.2027"),
    body(1, "2026-12-01"),
    body(1, "2029-01-01"),
    body("x".repeat(2000), "2027-01-15"),
  ];
  for (const b of bad) assert.equal((await s.routes.PUT(s.call("PUT", b))).status, 400, JSON.stringify(b).slice(0, 80));
  assert.equal((await s.routes.DELETE(s.call("DELETE", { endpoint: 5 }))).status, 400);
  assert.equal(s.rows.size, 0);
  // Apple's, Mozilla's and Microsoft's push services too.
  for (const ep of ["https://web.push.apple.com/QGx", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-db5p.notify.windows.com/w/?token=x"]) {
    assert.equal((await s.routes.PUT(s.call("PUT", { ...body(1, "2027-01-15"), subscription: { endpoint: ep, keys: { p256dh: P256DH, auth: AUTH } } }))).status, 200, ep);
  }
});

test("30 changes a day per IP, then 429 until the next day (UTC); other IPs unaffected", async () => {
  const s = setup();
  for (let i = 0; i < PUSH_WRITES_PER_IP; i++) {
    const res = await (i % 2 ? s.routes.DELETE(s.call("DELETE", { endpoint: endpoint(i) })) : s.routes.PUT(s.call("PUT", body(i, "2027-01-15"))));
    assert.equal(res.status, 200, `write ${i + 1}`);
  }
  assert.equal((await s.routes.PUT(s.call("PUT", body(99, "2027-01-15")))).status, 429);
  assert.equal((await s.routes.DELETE(s.call("DELETE", { endpoint: endpoint(1) }))).status, 429);
  assert.equal((await s.routes.GET()).status, 200, "the key isn't a change");
  assert.equal((await s.routes.PUT(s.call("PUT", body(99, "2027-01-15"), "198.51.100.4"))).status, 200);
  s.advance(86_400_000);
  assert.equal((await s.routes.PUT(s.call("PUT", body(99, "2027-01-15")))).status, 200);
});

test("Berlin's today and tomorrow: across both clock changes, month and year ends, a leap day, and near midnight", () => {
  assert.deepEqual(ticketPushDays(Date.parse("2027-03-28T07:00:00Z")), { today: "2027-03-28", tomorrow: "2027-03-29" });
  assert.deepEqual(ticketPushDays(Date.parse("2027-03-27T07:00:00Z")), { today: "2027-03-27", tomorrow: "2027-03-28" });
  assert.deepEqual(ticketPushDays(Date.parse("2026-10-25T07:00:00Z")), { today: "2026-10-25", tomorrow: "2026-10-26" });
  assert.deepEqual(ticketPushDays(Date.parse("2027-01-31T07:00:00Z")), { today: "2027-01-31", tomorrow: "2027-02-01" });
  assert.deepEqual(ticketPushDays(Date.parse("2027-02-28T07:00:00Z")), { today: "2027-02-28", tomorrow: "2027-03-01" });
  assert.deepEqual(ticketPushDays(Date.parse("2028-02-28T07:00:00Z")), { today: "2028-02-28", tomorrow: "2028-02-29" });
  assert.deepEqual(ticketPushDays(Date.parse("2026-12-31T07:00:00Z")), { today: "2026-12-31", tomorrow: "2027-01-01" });
  // 23:30 UTC is already the next day in Berlin, in winter and in summer.
  assert.deepEqual(ticketPushDays(Date.parse("2026-12-31T23:30:00Z")), { today: "2027-01-01", tomorrow: "2027-01-02" });
  assert.deepEqual(ticketPushDays(Date.parse("2027-06-30T22:30:00Z")), { today: "2027-07-01", tomorrow: "2027-07-02" });
});

test("the messages, word for word", () => {
  const days = { today: "2027-01-14", tomorrow: "2027-01-15" };
  assert.equal(ticketMessage("2027-01-15", days), "Your bike ticket ends tomorrow (Fri 15 Jan).");
  assert.equal(ticketMessage("2027-01-14", days), "Your bike ticket ends today. Bought a new one? Open Velobahn to renew.");
  assert.equal(ticketMessage("2027-01-20", days), null);
});

test("the cron: only with its secret; tomorrow's and today's endings told, opening at My bike ticket; the others not", async () => {
  const s = setup("2027-01-14T07:00:00Z");
  for (const [n, end] of [[1, "2027-01-15"], [2, "2027-01-14"], [3, "2027-01-20"], [4, "2027-01-13"]] as const) await s.routes.PUT(s.call("PUT", body(n, end), `198.51.100.${n}`));
  assert.equal((await s.runCron(null)).status, 401);
  assert.equal((await s.runCron("Bearer wrong")).status, 401);
  assert.equal(s.sent.length, 0);
  assert.equal((await s.runCron()).status, 200);
  assert.deepEqual(
    s.sent.map((x) => [x.endpoint, x.payload.body]).sort(),
    [
      [endpoint(1), "Your bike ticket ends tomorrow (Fri 15 Jan)."],
      [endpoint(2), "Your bike ticket ends today. Bought a new one? Open Velobahn to renew."],
    ],
  );
  assert.ok(s.sent.every((x) => x.payload.title === "Velobahn" && x.payload.url === "/?settings=ticket"));
  const none = setup(undefined, { secret: null });
  assert.equal((await none.runCron("Bearer ")).status, 401, "no secret set: never open");
});

test("the cron run twice in a day: one notification per phone", async () => {
  const s = setup("2027-01-14T07:00:00Z");
  await s.routes.PUT(s.call("PUT", body(1, "2027-01-15")));
  await s.runCron();
  s.at("2027-01-14T07:05:00Z");
  await s.runCron();
  assert.equal(s.sent.length, 1);
  // The next day it's told again: it ends today.
  s.at("2027-01-15T07:00:00Z");
  await s.runCron();
  assert.equal(s.sent.length, 2);
  assert.match(s.sent[1].payload.body, /ends today/);
});

test("the cron forgets phones the push service no longer knows (404, 410) and tickets ended over a day ago; keeps the rest", async () => {
  // Saved days before; the cron runs on the 14th.
  const s = setup("2027-01-10T07:00:00Z");
  for (const [n, end] of [[1, "2027-01-15"], [2, "2027-01-15"], [3, "2027-01-13"], [4, "2027-01-12"]] as const) assert.equal((await s.routes.PUT(s.call("PUT", body(n, end)))).status, 200);
  s.at("2027-01-14T07:00:00Z");
  s.answers.set(endpoint(1), "gone");
  s.answers.set(endpoint(2), "failed");
  const res = await s.runCron();
  assert.deepEqual(await res.json(), { sent: 0, gone: 1, failed: 1, ended: 1 });
  assert.deepEqual([...s.rows.keys()].sort(), [endpoint(2), endpoint(3)], "a failure isn't a goodbye; ended yesterday stays a day");
});
