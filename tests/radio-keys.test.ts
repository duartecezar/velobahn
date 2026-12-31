// D10 (v0.9.1): the planner's and Settings' radio groups as a keyboard expects them. Tab visits the
// checked choice once, arrows move and choose (wrapping), Space chooses, Tab leaves. One route is
// current, whatever is open. "Report a problem" and the small buttons get a full 44px tap area.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Itinerary, Place } from "../lib/contract";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { onRadioKey, radioTabIndex } from "../components/radio";
import { componentHarness } from "./component-harness";

function group(n: number) {
  const log: string[] = [];
  const radios: any[] = [];
  const root = { querySelectorAll: () => radios };
  for (let i = 0; i < n; i++)
    radios.push({ closest: () => root, focus: () => log.push(`focus ${i}`), click: () => log.push(`click ${i}`) });
  const press = (at: number, key: string) => {
    let prevented = false;
    onRadioKey({ key, currentTarget: radios[at], preventDefault: () => (prevented = true) } as any);
    return prevented;
  };
  return { log, press };
}

test("D10: arrows move to a neighbour and choose it, wrapping round; other keys are the browser's", () => {
  const g = group(3);
  assert.equal(g.press(0, "ArrowRight"), true);
  assert.equal(g.press(2, "ArrowRight"), true, "wraps to the first");
  g.press(0, "ArrowLeft");
  g.press(1, "ArrowDown");
  g.press(1, "ArrowUp");
  assert.deepEqual(g.log, ["focus 1", "click 1", "focus 0", "click 0", "focus 2", "click 2", "focus 2", "click 2", "focus 0", "click 0"]);
  for (const key of ["Tab", " ", "Enter", "a"]) assert.equal(g.press(0, key), false, key);
  assert.equal(g.log.length, 10, "nothing else moved or chosen");
});

test("D10: Tab stops at the checked choice only, or the first when none is checked", () => {
  assert.deepEqual([false, true, false].map((c, i) => radioTabIndex(c, i, true)), [-1, 0, -1]);
  assert.deepEqual([false, false, false].map((c, i) => radioTabIndex(c, i, false)), [0, -1, -1]);
});

/** Every radiogroup in the tree, with its radios. */
function groups(tree: any) {
  const out: { name: string; radios: any[] }[] = [];
  const walk = (n: any, inside: any[] | null): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach((c) => walk(c, inside));
    if (n.props?.role === "radiogroup") {
      const radios: any[] = [];
      out.push({ name: n.props["aria-label"] ?? n.props["aria-labelledby"], radios });
      return walk(n.props.children, radios);
    }
    if (n.props?.role === "radio" && inside) inside.push(n.props);
    walk(n.props?.children, inside);
  };
  walk(tree, null);
  return out;
}

function roving(name: string, radios: any[]) {
  assert.ok(radios.length >= 2, name);
  assert.equal(radios.filter((r) => r.tabIndex === 0).length, 1, `${name}: one Tab stop`);
  const checked = radios.find((r) => r["aria-checked"]);
  if (checked) assert.equal(checked.tabIndex, 0, `${name}: on the checked one`);
  for (const r of radios) assert.equal(r.onKeyDown, onRadioKey, `${name}: arrow keys`);
}

test("D10: Your bike, Elevators and My bike ticket: one Tab stop each, on the checked choice, with arrow keys", () => {
  const host = componentHarness("SettingsSheet", "SettingsSheet", {
    "./Sheet": { Sheet: "Sheet" },
    "./Backup": { BackupSettings: "BackupSettings" },
    "./SyncSettings": { SyncSettings: "SyncSettings" },
    "./TicketPush": { TicketPush: "TicketPush" },
    "./MoveData": { MoveData: "MoveData" },
    "@/lib/speech": { canSpeak: () => false, speak() {} },
    "@/lib/pwa": { installHintShown: () => false, phoneNow: () => 0 },
    "@/lib/sync-app": { appSync: () => null },
  });
  const tree = host.render({ settings: { ...DEFAULT_SETTINGS, ticket: "AB" }, offered: true, onChange() {}, onClose() {}, onCopied() {}, onAdded() {}, onReport() {} });
  const found = groups(tree);
  assert.deepEqual(found.map((g) => g.name), ["settings-bike", "settings-elevators", "settings-ticket"]);
  for (const g of found) roving(g.name, g.radios);
  const ticket = found[2].radios;
  assert.equal(ticket.find((r) => r.tabIndex === 0)["aria-checked"], true);
});

test("D10: When: named by its legend, one Tab stop on the checked choice, arrow keys", () => {
  const host = componentHarness("TimeControl", "TimeControl");
  const tree = host.render({ mode: "arrive", value: "2026-12-31T09:00", onModeChange() {}, onValueChange() {} });
  const [when] = groups(tree);
  assert.equal(when.name, "time-when");
  let legend: any = null;
  const walk = (n: any): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.type === "legend") legend = n.props;
    walk(n.props?.children);
  };
  walk(tree);
  assert.equal(legend.id, "time-when");
  assert.match(String(legend.children).trim(), /^When$/);
  roving("When", when.radios);
  assert.equal(when.radios[2].tabIndex, 0, "Arrive by");
});

const T0 = Date.parse("2026-12-17T09:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const a: Place = { id: "a", kind: "address", name: "Musterweg 1", lat: 52.5, lon: 13 };
const b: Place = { id: "b", kind: "address", name: "Beispielweg 2", lat: 52.51, lon: 13.01 };
const card = (endMin: number): Itinerary => ({
  startTime: iso(0),
  endTime: iso(endMin),
  durationSec: endMin * 60,
  transfers: 0,
  legs: [{ mode: "BIKE", from: a, to: b, startTime: iso(0), endTime: iso(endMin), durationSec: endMin * 60, realTime: false, geometry: [[13, 52.5], [13.01, 52.51]] }],
});

test("D10: one route is current, the highlighted one, whichever card is open", () => {
  const host = componentHarness("ItineraryList", "ItineraryList", { "./PlatformBadge": { PlatformBadge: "PlatformBadge" } });
  const heads = (selected: number, open: number | null) => {
    const tree = host.render({ itineraries: [card(20), card(25), card(30)], selected, open, onOpen() {}, onStart() {}, onNewRoute() {}, onFocusLeg() {}, ticket: "none", avoid: [], elevators: "any", onOpenSettings() {} });
    const out: any[] = [];
    const walk = (n: any): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      if (n.props?.className === "itinerary-head") out.push(n.props);
      walk(n.props?.children);
    };
    walk(tree);
    return out;
  };
  for (const [selected, open] of [[1, null], [1, 2], [0, 0]] as const) {
    const h = heads(selected, open);
    assert.deepEqual(h.map((p) => p["aria-current"] === true), h.map((_, i) => i === selected), `selected ${selected}, open ${open}`);
    assert.deepEqual(h.map((p) => p["aria-expanded"]), h.map((_, i) => i === open));
  }
});

test("D10: the ticket reminder's close button says what it closes", () => {
  const source = readFileSync(new URL("../components/TicketReminder.tsx", import.meta.url), "utf8");
  assert.match(source, /className="note-close" aria-label="Close ticket reminder"/);
});

test("D10: 'Report a problem' alone in both places, a 44px underlined 15px semibold link in the accent text colour", () => {
  for (const file of ["Planner.tsx", "SettingsSheet.tsx"]) {
    const source = readFileSync(new URL(`../components/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /Something wrong\?/);
    assert.match(source, /className="link report-link"[\s\S]{0,160}?\}>\s*Report a problem\s*<\/button>/, file);
  }
});

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, selector);
  return css.slice(at, css.indexOf("\n}", at)).replace(/\s+/g, " ");
};

test("D10: 44px tap areas: the gear, History, the segments, a leg's row, the reminder's ×, sync fields and text buttons", () => {
  assert.match(rule(".settings-open"), /width: 44px; min-width: 44px; height: 44px;/);
  assert.match(rule(".history-open"), /min-width: 44px; min-height: 44px;/);
  assert.match(rule(".segmented button"), /min-width: 44px; min-height: 44px;/);
  assert.match(rule(".leg-tap"), /min-height: 44px;/);
  assert.match(rule(".moved-note > button.note-close"), /width: 44px; height: 44px;/);
  assert.match(rule(".sync-field,\n.sync-group input.move-code"), /min-height: 44px;/);
  assert.match(rule(".sync-group button.link"), /min-width: 44px; min-height: 44px;/);
  assert.match(rule("button.report-link"), /display: block; min-height: 44px; text-align: left; font-size: 15px; font-weight: 600; color: var\(--accent-text\);/);
  assert.match(rule("button.link"), /text-decoration: underline;/);
  assert.match(rule(".save-as button.link"), /min-height: 40px;/, "Save as keeps its 40px");
  assert.match(rule(".segmented button:focus-visible,\n.place-chip:focus-visible"), /outline-offset: -3px;/, "the inset segment focus stays");
});
