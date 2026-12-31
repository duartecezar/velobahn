// "Send anonymous usage counts" (v0.8.0): in Settings only where the app has its database, off
// unless switched on, with what it sends said under it; the Start sends nothing while it is off.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import { DEFAULT_SETTINGS, type Settings } from "../lib/settings";
import { sendsStartCounts, sendStartCounts } from "../lib/usage-client";
import { USAGE_SWITCH_LABEL, USAGE_TEXTS } from "../lib/usage-counts";
import { componentHarness } from "./component-harness";

const westend = { name: "S Westend", lat: 52.51814, lon: 13.28476 };
const gesundbrunnen = { name: "S+U Gesundbrunnen", lat: 52.54886, lon: 13.38833 };
const s41: Leg = { mode: "TRANSIT", transitMode: "SUBURBAN", lineName: "S41", from: westend, to: gesundbrunnen, startTime: "2027-01-12T07:06:00Z", endTime: "2027-01-12T07:24:00Z", durationSec: 1080, realTime: true, geometry: [[13.28476, 52.51814], [13.38833, 52.54886]] };
const route: Itinerary = { startTime: "2027-01-12T07:00:00Z", endTime: "2027-01-12T07:30:00Z", durationSec: 1800, transfers: 0, legs: [s41], profiles: ["fastest"] };
const ON: Settings = { ...DEFAULT_SETTINGS, usageCounts: true };

function beacons(t: TestContext) {
  const sent: { url: string; body: string }[] = [];
  const nav = { sendBeacon: (url: string, blob: Blob) => (sent.push({ url, body: "" }), void blob.text().then((b) => (sent.at(-1)!.body = b)), true) };
  const old = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: nav });
  t.after(() => (old ? Object.defineProperty(globalThis, "navigator", old) : Reflect.deleteProperty(globalThis, "navigator")));
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("no request expected");
  });
  return sent;
}

test("off by default: a Start sends nothing; with no database, nothing either", (t) => {
  const sent = beacons(t);
  sendStartCounts(route, DEFAULT_SETTINGS, true);
  sendStartCounts(route, ON, false);
  assert.equal(sent.length, 0);
  assert.equal(sendsStartCounts(DEFAULT_SETTINGS, true), false);
  assert.equal(sendsStartCounts(ON, false), false);
});

test("switched on: one beacon at Start with names from the lists and the stations, no coordinate", async (t) => {
  const sent = beacons(t);
  sendStartCounts(route, ON, true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, "/api/count");
  assert.deepEqual(JSON.parse(sent[0].body), { profile: "fastest", bike: "normal", elevators: "any", stations: ["S Westend", "S+U Gesundbrunnen"] });
  assert.doesNotMatch(sent[0].body, /52\.|13\.|lat|lon/);
});

test("D6: a failed send never stops the trip: the beacon throwing, the request refused, a route that can't be read", async (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      sendBeacon: () => {
        throw new Error("beacon refused");
      },
    },
  });
  t.after(() => (old ? Object.defineProperty(globalThis, "navigator", old) : Reflect.deleteProperty(globalThis, "navigator")));
  const fetched = t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("offline");
  });
  assert.doesNotThrow(() => sendStartCounts(route, ON, true));
  assert.doesNotThrow(() => sendStartCounts({ ...route, legs: null } as unknown as Itinerary, ON, true));
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { sendBeacon: () => false } });
  assert.doesNotThrow(() => sendStartCounts(route, ON, true));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetched.mock.callCount(), 1, "the fallback request was tried once, and its failure swallowed");
});

function settingsSheet(offered: boolean, settings: Settings = DEFAULT_SETTINGS) {
  const changes: Settings[] = [];
  const host = componentHarness("SettingsSheet", "SettingsSheet", {
    "./Sheet": { Sheet: "Sheet" },
    "./Backup": { BackupSettings: "BackupSettings" },
    "./SyncSettings": { SyncSettings: "SyncSettings" },
    "./TicketPush": { TicketPush: "TicketPush" },
    "./MoveData": { MoveData: "MoveData" },
    "@/lib/speech": { canSpeak: () => false, speak() {} },
    "@/lib/pwa": { installHintShown: () => false, phoneNow: () => 0 },
  });
  const reports: unknown[] = [];
  const tree = host.render({ settings, offered, onChange: (s: Settings) => changes.push(s), onClose() {}, onCopied() {}, onAdded() {}, onReport: (opener: unknown) => reports.push(opener) });
  const texts: string[] = [];
  const walk = (n: any): void => {
    if (n == null || typeof n === "boolean") return;
    if (typeof n !== "object") return void texts.push(String(n));
    if (Array.isArray(n)) return n.forEach(walk);
    walk(n.props?.children);
  };
  walk(tree);
  const find = (match: (n: any) => boolean) => {
    const go = (n: any): any => {
      if (!n || typeof n !== "object") return null;
      if (Array.isArray(n)) return n.map(go).find(Boolean);
      if (match(n)) return n;
      return go(n.props?.children);
    };
    return go(tree);
  };
  return { host, changes, reports, text: texts.join(" "), find };
}

test("Settings: the switch and its words only where the app has its database; off by default; on is stored", () => {
  const without = settingsSheet(false);
  assert.ok(!without.text.includes(USAGE_SWITCH_LABEL));
  assert.ok(!without.text.includes("Report a problem"));
  const s = settingsSheet(true);
  assert.ok(s.text.includes(USAGE_SWITCH_LABEL));
  for (const text of USAGE_TEXTS) assert.ok(s.text.includes(text));
  const label = s.find((n) => n.props?.className === "settings-toggle" && JSON.stringify(n.props.children).includes(USAGE_SWITCH_LABEL));
  const input = (label.props.children as any[]).find((c: any) => c?.type === "input");
  assert.equal(input.props.checked, false);
  // D6: the switch is described by what it adds and by what is counted anyway, in that order.
  const ids = String(input.props["aria-describedby"]).split(" ");
  assert.deepEqual(ids.map((id) => s.find((n) => n.props?.id === id)?.props.children), [USAGE_TEXTS[0], USAGE_TEXTS[1]]);
  const third = s.find((n) => n.type === "p" && n.props?.children === USAGE_TEXTS[2]);
  assert.ok(third && !third.props.id, "the storage paragraph doesn't describe the switch");
  input.props.onChange({ target: { checked: true } });
  assert.equal(s.changes.at(-1)?.usageCounts, true);
  const tapped = { tapped: true };
  s.host.button("Report a problem").onClick({ currentTarget: tapped });
  assert.equal(s.reports.length, 1);
  assert.equal(s.reports[0], tapped, "Settings hands on the button as tapped (review of v0.9.0)");
});
