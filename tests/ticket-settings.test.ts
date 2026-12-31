// D7 (v0.9.1): Settings opened at My bike ticket (its notification) lands on the heading, clear of
// the sticky header; the dates are labelled and laid out as decided; the iPhone's install hint is
// information. Nothing asks for permission until the switch is turned on.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { DEFAULT_SETTINGS, type Settings } from "../lib/settings";
import { componentHarness } from "./component-harness";

function settings(t: TestContext, value: Settings, focus: "ticket" | null, hint = false) {
  const calls: string[] = [];
  const heading = {
    focus: (o?: FocusOptions) => calls.push(`focus ${JSON.stringify(o)}`),
    scrollIntoView: (o?: ScrollIntoViewOptions) => calls.push(`scroll ${JSON.stringify(o)}`),
  };
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { getElementById: (id: string) => (id === "settings-ticket" ? heading : null) } });
  t.after(() => (saved ? Object.defineProperty(globalThis, "document", saved) : Reflect.deleteProperty(globalThis, "document")));
  const asked: string[] = [];
  const host = componentHarness("SettingsSheet", "SettingsSheet", {
    "./Sheet": { Sheet: "Sheet" },
    "./Backup": { BackupSettings: "BackupSettings" },
    "./SyncSettings": { SyncSettings: "SyncSettings" },
    "./TicketPush": { TicketPush: "TicketPush" },
    "./MoveData": { MoveData: "MoveData" },
    "@/lib/speech": { canSpeak: () => false, speak() {} },
    "@/lib/pwa": { installHintShown: () => hint, phoneNow: () => 0 },
    "@/lib/sync-app": { appSync: () => null },
  });
  const tree = host.render({ settings: value, focus, offered: false, onChange() {}, onClose() {}, onCopied() {}, onAdded() {} });
  t.after(() => host.unmount());
  return { tree, calls, asked, host };
}

function find(node: any, match: (n: any) => boolean): any {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) return node.map((n) => find(n, match)).find(Boolean) ?? null;
  if (match(node)) return node;
  return find(node.props?.children, match);
}
function all(node: any, match: (n: any) => boolean, out: any[] = []): any[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    node.forEach((n) => all(n, match, out));
    return out;
  }
  if (match(node)) out.push(node);
  all(node.props?.children, match, out);
  return out;
}
const text = (n: any): string =>
  n == null || typeof n === "boolean" ? "" : typeof n !== "object" ? String(n) : Array.isArray(n) ? n.map(text).join("") : text(n.props?.children);

test("D7: opened at My bike ticket: the heading takes focus, then scrolls to the sheet's padding in one jump", (t) => {
  const s = settings(t, DEFAULT_SETTINGS, "ticket");
  assert.deepEqual(s.calls, ['focus {"preventScroll":true}', 'scroll {"block":"start","behavior":"instant"}']);
  const heading = find(s.tree, (n) => n.type === "h3" && n.props?.id === "settings-ticket");
  assert.equal(heading.props.tabIndex, -1);
  // The next Tab: the checked ticket choice, the group's only Tab stop.
  const radios = all(find(s.tree, (n) => n.props?.role === "radiogroup" && n.props["aria-labelledby"] === "settings-ticket"), (n) => n.props?.role === "radio");
  assert.deepEqual(radios.filter((r) => r.props.tabIndex === 0).map((r) => text(r)), ["None"]);
});

test("D7: opened anywhere else: no focus moved, nothing scrolled", (t) => {
  assert.deepEqual(settings(t, DEFAULT_SETTINGS, null).calls, []);
});

test("D7: None shows no dates; AB without dates shows 'Valid from' and 'Valid until', both optional, no switch", (t) => {
  const dates = (tree: any) => {
    const el = find(tree, (n) => typeof n.type === "function" && n.type.name === "TicketDates");
    return el ? el.type(el.props) : null;
  };
  assert.equal(dates(settings(t, DEFAULT_SETTINGS, null).tree), null);
  const s = settings(t, { ...DEFAULT_SETTINGS, ticket: "AB" }, null);
  const shown = dates(s.tree);
  const labels = all(shown, (n) => n.type === "label" && n.props?.className === "ticket-date");
  assert.deepEqual(labels.map((l) => text(l.props.children[0])), ["Valid from", "Valid until"]);
  for (const l of labels) {
    const input = find(l, (n) => n.type === "input");
    assert.equal(input.props.type, "date");
    assert.equal(input.props.required, undefined);
  }
  assert.equal(find(shown, (n) => n.type === "TicketPush"), null, "no end date: no switch");
  const dated = settings(t, { ...DEFAULT_SETTINGS, ticket: "AB", ticketFrom: "2026-12-20", ticketTo: "2027-01-19" }, null);
  assert.equal(find(dates(dated.tree), (n) => n.type === "TicketPush").props.ticketTo, "2027-01-19");
});

test("D7: the iPhone hint, as information: the steps, then where the data is, without sync where it isn't offered", (t) => {
  const s = settings(t, DEFAULT_SETTINGS, null, true);
  const hint = find(s.tree, (n) => n.props?.className === "install-hint");
  assert.equal(hint.props.role, "note");
  assert.deepEqual(all(hint, (n) => n.type === "p").map(text), [
    "Tap Share, then Add to Home Screen.",
    "The Home Screen app keeps its data separate from Safari. Save a backup here and restore it there.",
  ]);
});

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, selector);
  return css.slice(at, css.indexOf("\n}", at)).replace(/\s+/g, " ");
};

test("D7: the layout: scroll padding under the header; labels over fields; two columns from 344px; a full-width switch row; the hint's surface", () => {
  assert.match(rule(".sheet"), /scroll-padding-block-start: 60px;/);
  assert.match(rule(".ticket-dates-range"), /container-type: inline-size;/);
  assert.match(rule(".ticket-dates-fields"), /grid-template-columns: minmax\(0, 1fr\); gap: 8px;/);
  assert.match(css.replace(/\s+/g, " "), /@container \(min-width: 344px\) \{ \.ticket-dates-fields \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); gap: 12px; \} \}/);
  assert.match(rule(".ticket-date"), /display: grid; gap: 4px;/);
  assert.match(rule(".ticket-date span"), /font-size: 13px; font-weight: 600;/);
  assert.match(rule(".ticket-dates-range input"), /min-height: 44px;/);
  assert.match(rule(".ticket-dates-range input"), /font-size: 16px;/);
  assert.match(rule(".ticket-push"), /align-self: stretch;/);
  assert.match(rule(".settings-toggle"), /min-height: 44px;/);
  assert.match(rule(".settings-toggle input"), /width: 22px; height: 22px;/);
  assert.match(rule(".install-hint"), /padding: 12px; border-radius: 8px; background: var\(--surface\); color: var\(--fg\); font-size: 14px; line-height: 1\.4;/);
  assert.match(rule(".install-hint p + p"), /margin-top: 6px;/);
});

test("D7: nothing asks for notification permission but turning the switch on", () => {
  const source = readFileSync(new URL("../components/TicketPush.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /requestPermission/);
  const lib = readFileSync(new URL("../lib/ticket-push.ts", import.meta.url), "utf8");
  const turnOn = lib.indexOf("turnOn");
  const asks = [...lib.matchAll(/env\.requestPermission\(\)/g)].map((m) => m.index!);
  assert.ok(asks.length > 0 && asks.every((i) => i > turnOn), "only inside turnOn");
});
