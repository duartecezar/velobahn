// "Report a problem" (v0.8.0): what a report holds, what the server keeps of it, its limits and its
// words. The search is attached only as names and routes shown, never a coordinate. Public
// stations; the texts and routes are made up.
import "./server-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import { readReport, REPORT_ATTACH_LABEL, REPORT_ERRORS, REPORT_HELP, REPORT_PRIVACY, REPORT_SENT, reportCount, reportIncludes, reportPlaces, reportSearch, type ReportBody } from "../lib/report";

const { reportRoutes, REPORTS_PER_DAY, REPORTS_PER_IP } = await import("../lib/server/report");

const westend = { name: "S Westend", lat: 52.51814, lon: 13.28476 };
const gesundbrunnen = { name: "S+U Gesundbrunnen", lat: 52.54886, lon: 13.38833 };
const leg = (mode: Leg["mode"], from: typeof westend, to: typeof westend, extra: Partial<Leg> = {}): Leg => ({
  mode, from, to, startTime: "2027-01-12T07:06:00Z", endTime: "2027-01-12T07:24:00Z", durationSec: 1080, realTime: true, geometry: [[from.lon, from.lat], [to.lon, to.lat]], ...extra,
});
const route: Itinerary = {
  startTime: "2027-01-12T07:00:00Z", endTime: "2027-01-12T07:30:00Z", durationSec: 1800, transfers: 0, profiles: ["fastest"],
  legs: [
    leg("BIKE", { name: "Spandauer Damm", lat: 52.5208, lon: 13.2849 }, westend, { durationSec: 180 }),
    leg("TRANSIT", westend, gesundbrunnen, { transitMode: "SUBURBAN", lineName: "S41" }),
  ],
};
/** Every number and key anywhere in a value: no coordinate may be among them. */
function leaves(v: unknown, out: { keys: string[]; numbers: number[]; strings: string[] } = { keys: [], numbers: [], strings: [] }) {
  if (typeof v === "number") out.numbers.push(v);
  else if (typeof v === "string") out.strings.push(v);
  else if (Array.isArray(v)) v.forEach((x) => leaves(x, out));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) (out.keys.push(k), leaves(x, out));
  return out;
}
const noCoordinates = (v: unknown) => {
  const { keys, numbers, strings } = leaves(v);
  assert.ok(!keys.some((k) => /^(lat|lon|lng|latitude|longitude|geometry|coordinates|ip)$/i.test(k)), `keys: ${keys}`);
  assert.ok(!numbers.some((n) => !Number.isInteger(n)), `numbers: ${numbers}`);
  assert.ok(!strings.some((s) => /\d+[.,]\d{3,}/.test(s)), `strings: ${strings}`);
};

test("the attached search: the names and routes shown, with no coordinate", () => {
  const search = reportSearch("Spandauer Damm", "Mauerpark", [route]);
  assert.deepEqual(search, {
    from: "Spandauer Damm",
    to: "Mauerpark",
    routes: [
      {
        profiles: ["fastest"],
        startTime: "2027-01-12T07:00:00Z",
        endTime: "2027-01-12T07:30:00Z",
        legs: [
          { mode: "BIKE", from: "Spandauer Damm", to: "S Westend", durationSec: 180 },
          { mode: "SUBURBAN", line: "S41", from: "S Westend", to: "S+U Gesundbrunnen", durationSec: 1080 },
        ],
      },
    ],
  });
  noCoordinates(search);
  assert.deepEqual(readReport({ text: "x", version: "0.8.0", search }), { text: "x", version: "0.8.0", search });
});

test("what the server keeps: text of 1–1000 characters, a version, and the search rebuilt field by field", () => {
  assert.deepEqual(readReport({ text: "  The S41 shows no platform.  ", version: "0.8.0" }), { text: "The S41 shows no platform.", version: "0.8.0" });
  assert.equal(readReport({ text: "", version: "0.8.0" }), null);
  assert.equal(readReport({ text: "   ", version: "0.8.0" }), null);
  assert.equal(readReport({ text: "x".repeat(1001), version: "0.8.0" }), null);
  assert.ok(readReport({ text: "x".repeat(1000), version: "0.8.0" }));
  assert.equal(readReport({ text: "x", version: "latest" }), null);
  assert.equal(readReport({ text: "x" }), null);
  assert.equal(readReport("x"), null);
  // Anything else sent along is dropped, never kept.
  const search = reportSearch("Spandauer Damm", "Mauerpark", [route]);
  const sneaky = { ...search, fromLatLon: [52.52, 13.28], routes: search.routes.map((r) => ({ ...r, geometry: [[13.28, 52.52]], legs: r.legs.map((l) => ({ ...l, lat: 52.5 })) })) };
  const kept = readReport({ text: "x", version: "0.8.0", search: sneaky, ip: "203.0.113.7", lat: 52.5 });
  assert.deepEqual(kept, { text: "x", version: "0.8.0", search });
  noCoordinates(kept);
  // A name that looks like a coordinate makes the search unusable: refused, not kept.
  assert.equal(readReport({ text: "x", version: "0.8.0", search: { ...search, from: "52.52080, 13.28490" } }), null);
  assert.equal(readReport({ text: "x", version: "0.8.0", search: { ...search, routes: Array(9).fill(search.routes[0]) } }), null);
});

function server(o: { claim?: (r: ReportBody, limit: number) => Promise<boolean>; now?: number } = {}) {
  const kept: { report: ReportBody; limit: number }[] = [];
  const routes = reportRoutes({
    store: { claim: o.claim ?? (async (report, limit) => (kept.push({ report, limit }), true)) },
    now: () => o.now ?? Date.parse("2027-01-12T10:00:00Z"),
  });
  const post = (body: unknown, ip = "203.0.113.7") =>
    routes.POST(new Request("https://velobahn.app/api/report", { method: "POST", headers: { "x-forwarded-for": ip }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { routes, post, kept };
}

test("POST /api/report: kept with the day's limit, answered 201; nothing about the rider reaches the table", async () => {
  const s = server();
  const res = await s.post({ text: "Wrong platform at S Westend.", version: "0.8.0" }, "198.51.100.23, 10.0.0.1");
  assert.equal(res.status, 201);
  assert.deepEqual(s.kept, [{ report: { text: "Wrong platform at S Westend.", version: "0.8.0" }, limit: REPORTS_PER_DAY }]);
  assert.equal(REPORTS_PER_DAY, 100);
  assert.doesNotMatch(JSON.stringify(s.kept), /198\.51\.100\.23|10\.0\.0\.1/, "no IP reaches the table");
  noCoordinates(s.kept);
});

test("POST /api/report: five per IP a day, counted in memory; another IP, or the next day, may again", async () => {
  assert.equal(REPORTS_PER_IP, 5);
  let now = Date.parse("2027-01-12T10:00:00Z");
  const kept: ReportBody[] = [];
  const routes = reportRoutes({ store: { claim: async (r) => (kept.push(r), true) }, now: () => now });
  const post = (ip: string) => routes.POST(new Request("https://velobahn.app/api/report", { method: "POST", headers: { "x-forwarded-for": ip }, body: JSON.stringify({ text: "x", version: "0.8.0" }) }));
  for (let i = 0; i < 5; i++) assert.equal((await post("203.0.113.7")).status, 201);
  assert.equal((await post("203.0.113.7")).status, 429);
  assert.equal((await post("203.0.113.8")).status, 201);
  now += 24 * 3600_000;
  assert.equal((await post("203.0.113.7")).status, 201);
  assert.equal(kept.length, 7);
});

test("POST /api/report: the app's day full is 429; a bad body is 400 and nothing is kept", async () => {
  const full = server({ claim: async () => false });
  const res = await full.post({ text: "x", version: "0.8.0" });
  assert.equal(res.status, 429);
  const s = server();
  for (const body of [{ text: "", version: "0.8.0" }, { text: "x" }, "not json", JSON.stringify({ text: "x".repeat(30_000), version: "0.8.0" })]) {
    assert.equal((await s.post(body)).status, 400);
  }
  assert.equal(s.kept.length, 0);
});

test("the words: what is kept, the help, the box and what it adds, as decided (D4, D5)", () => {
  assert.equal(REPORT_PRIVACY, "Stored in Frankfurt (EU) for 180 days, then deleted. We keep your report and the app version. We don’t store your IP address with the report.");
  assert.equal(REPORT_HELP, "Leave out your name and address.");
  assert.equal(REPORT_ATTACH_LABEL, "Attach this search");
  assert.equal(REPORT_SENT, "Thanks. Your report was sent.");
  assert.deepEqual(REPORT_ERRORS, {
    limited: "Too many reports today. Try again tomorrow.",
    failed: "Couldn\u2019t send the report. Check your connection and try again.",
    offline: "You’re offline. Reconnect and tap Send.",
  });
  assert.doesNotMatch(REPORT_PRIVACY, /anything else about you/, "no promise about free text");
  assert.equal(reportCount(""), "0 / 1000");
  assert.equal(reportCount("x".repeat(1000)), "1000 / 1000");
  const one = { from: "S Westend", to: "Mauerpark", routes: [{ profiles: [], startTime: "", endTime: "", legs: [] }] };
  assert.equal(reportPlaces(one), "S Westend → Mauerpark");
  assert.equal(reportIncludes(one), "Includes these place names and 1 route with times and leg details.");
});

test("D4: what attaching adds is read from the attachment: nine routes shown, eight attached, \"8 routes\"", () => {
  const leg = { mode: "BIKE" as const, from: { name: "S Westend", lat: 52.51814, lon: 13.28476 }, to: { name: "Mauerpark", lat: 52.5433, lon: 13.4026 }, startTime: "2027-01-12T07:00:00Z", endTime: "2027-01-12T07:30:00Z", durationSec: 1800, realTime: false, geometry: [] as [number, number][] };
  const nine = Array.from({ length: 9 }, () => ({ startTime: leg.startTime, endTime: leg.endTime, durationSec: 1800, transfers: 0, legs: [leg] }));
  const search = reportSearch("S Westend", "Mauerpark", nine);
  assert.equal(search.routes.length, 8);
  assert.equal(reportIncludes(search), "Includes these place names and 8 routes with times and leg details.");
  assert.equal(reportPlaces(search), "S Westend → Mauerpark");
});

test("the migration: reports deleted after 180 days and small station counts pruned every night; the earlier migrations untouched", () => {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const files = readdirSync(dir).sort();
  assert.deepEqual(files, [
    "20261218090000_sync_blobs.sql",
    "20261218150000_push_subscriptions.sql",
    "20261218160000_push_daily_claim.sql",
    "20261231120000_reports_and_counts.sql",
  ]);
  const sql = readFileSync(new URL("20261231120000_reports_and_counts.sql", dir), "utf8");
  assert.match(sql, /cron\.schedule\(\s*'reports-delete-after-180-days',\s*'15 2 \* \* \*',\s*\$\$delete from public\.reports where created_at < now\(\) - interval '180 days'\$\$\s*\)/);
  assert.match(sql, /\$\$delete from public\.daily_counts where name like 'station:%' and n < 5 and day < \(now\(\) at time zone 'Europe\/Berlin'\)::date\$\$/);
  for (const table of ["reports", "daily_counts"]) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security;`));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from anon, authenticated;`));
  }
  assert.doesNotMatch(sql, /create policy/i);
  const code = sql.replace(/--.*$/gm, "");
  assert.doesNotMatch(code, /\b(ip|inet|lat|lon|latitude|longitude)\b/i, "no column for an IP or a place");
});
