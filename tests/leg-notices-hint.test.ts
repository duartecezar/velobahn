// D12 (v0.9.1): a collapsed train leg with ordinary warnings says "Notices" beside its chevron, in
// the same one button; opened, a "Notices" heading sits over the list instead. A bus alone gets D1's
// note, not the hint. Nothing shown, and nothing asked, when there are none. Public stations; the
// train and the warnings are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import type { TrainCheck } from "../lib/train-status";
import { componentHarness } from "./component-harness";

const T0 = Date.parse("2027-01-12T07:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const westend = { name: "S Westend", lat: 52.51814, lon: 13.28476 };
const gesundbrunnen = { name: "S+U Gesundbrunnen", lat: 52.54886, lon: 13.38833 };
const s41: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S41",
  headsign: "Ringbahn S41",
  from: westend,
  to: gesundbrunnen,
  startTime: iso(6),
  endTime: iso(24),
  durationSec: 18 * 60,
  realTime: true,
  geometry: [[13.28476, 52.51814], [13.38833, 52.54886]],
};
const bike: Leg = { mode: "BIKE", from: westend, to: gesundbrunnen, startTime: iso(0), endTime: iso(6), durationSec: 360, realTime: false, geometry: [[13.28, 52.51], [13.28476, 52.51814]], alerts: ["Not a train."] };

function find(node: any, match: (n: any) => boolean): any {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) return node.map((n) => find(n, match)).find(Boolean) ?? null;
  if (match(node)) return node;
  return find(node.props?.children, match);
}
const textOf = (node: any): string =>
  node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : Array.isArray(node) ? node.map(textOf).join("") : textOf(node.props?.children);

/** LegDetail, taken from a rendered card, to call with each case. */
function legDetail() {
  const host = componentHarness("ItineraryList", "ItineraryList", {
    "./PlatformBadge": { PlatformBadge: "PlatformBadge" },
    "@/lib/api-client": { trainStatus: async () => ({ status: "unknown" }), departures: async () => [], askOtherTrains: async () => [] },
  });
  const card: Itinerary = { startTime: iso(0), endTime: iso(24), durationSec: 24 * 60, transfers: 0, legs: [bike, s41] };
  const tree = host.render({ itineraries: [card], selected: 0, open: 0, onOpen() {}, onStart() {}, onNewRoute() {}, onFocusLeg() {}, ticket: "none", avoid: [], elevators: "any", onOpenSettings() {} });
  host.unmount();
  return find(tree, (n) => typeof n.type === "function" && n.type.name === "LegDetail").type as (p: object) => any;
}
const LegDetail = legDetail();
const hint = (leg: Leg, open: boolean, bvg?: TrainCheck) => {
  const li = LegDetail({ leg, open, onTap() {}, bvg });
  const button = find(li, (n) => n.type === "button" && n.props?.className === "leg-tap");
  const tag = find(button, (n) => n.props?.className === "leg-notices-hint");
  return { tag, button };
};

test("D12: collapsed, a train with a Transitous alert or a BVG warning says 'Notices' beside the chevron, inside its one button", () => {
  const cases: [Leg, TrainCheck | undefined][] = [
    [{ ...s41, alerts: ["Elevator to platform 2 out of service."] }, undefined],
    [s41, { status: "running", notices: [{ id: "1", summary: "Works", text: "Works at S Westend." }] }],
  ];
  for (const [leg, bvg] of cases) {
    const { tag, button } = hint(leg, false, bvg);
    assert.equal(textOf(tag), "Notices");
    const what = find(button, (n) => n.props?.className === "leg-what");
    const kids = what.props.children.filter(Boolean);
    const at = kids.indexOf(tag);
    assert.ok(at >= 0 && kids[at + 1]?.props?.className === "leg-chevron", "right before the chevron");
  }
});

test("D12: no hint opened, for a bus alone, without warnings, after a failed lookup, or on a bike leg", () => {
  const alert = { ...s41, alerts: ["Elevator to platform 2 out of service."] };
  assert.equal(hint(alert, true).tag, null, "opened: the heading instead");
  assert.equal(hint(s41, false, { status: "unknown", replacementBus: true }).tag, null, "a bus alone: D1's note");
  assert.equal(hint(s41, false).tag, null);
  assert.equal(hint(s41, false, { status: "unknown" }).tag, null, "a failed or empty answer");
  assert.equal(hint(bike, false).tag, null);
  assert.ok(hint(alert, false, { status: "unknown", replacementBus: true }).tag, "a bus and a warning: the warning's hint");
});

test("D12: opened, a 'Notices' heading over the list, each warning once, in order; none without warnings", () => {
  const host = componentHarness("ItineraryList", "ItineraryList", {
    "./PlatformBadge": { PlatformBadge: "PlatformBadge" },
    "@/lib/api-client": { trainStatus: async () => ({ status: "unknown" }), departures: async () => [], askOtherTrains: async () => [] },
  });
  const leg = { ...s41, alerts: ["Elevator to platform 2 out of service.", "Elevator to platform 2 out of service"] };
  const card: Itinerary = { startTime: iso(6), endTime: iso(24), durationSec: 18 * 60, transfers: 0, legs: [leg] };
  const tree = host.render({ itineraries: [card], selected: 0, open: 0, onOpen() {}, onStart() {}, onNewRoute() {}, onFocusLeg() {}, ticket: "none", avoid: [], elevators: "any", onOpenSettings() {} });
  const details = find(tree, (n) => n.props?.leg === leg && n.props?.details).props.details;
  const shown = details.type(details.props);
  const box = find(shown, (n) => n.props?.className === "leg-details");
  const kids = box.props.children.flat?.(3).filter(Boolean) ?? [];
  const title = find(shown, (n) => n.type === "h3" && n.props?.className === "leg-alerts-title");
  assert.equal(textOf(title), "Notices");
  const list = find(shown, (n) => n.props?.["aria-label"] === "Notices");
  assert.equal(list.type, "ul");
  assert.equal(list.props.children.length, 1, "the same words once");
  assert.ok(kids.length > 0);
  const none = { ...s41 };
  const empty = details.type({ ...details.props, leg: none, notices: undefined, replacementBus: false });
  assert.equal(find(empty, (n) => n.props?.className === "leg-alerts-title"), null, "no empty heading");
  host.unmount();
});

test("D12: the hint 13px semibold on the notices' tint; the heading 14px bold; the list 14px/1.4, 6px apart", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const rule = (selector: string) => {
    const at = css.indexOf(`\n${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf("\n}", at)).replace(/\s+/g, " ");
  };
  assert.match(rule(".leg-notices-hint"), /padding: 2px 6px; border-radius: 6px; background: rgb\(234 179 8 \/ 0\.15\); color: var\(--fg\); font-size: 13px; font-weight: 600;/);
  assert.match(rule(".leg-alerts"), /background: rgb\(234 179 8 \/ 0\.15\); font-size: 14px; line-height: 1\.4;/);
  assert.match(rule(".leg-alerts li + li"), /margin-top: 6px;/);
  assert.match(rule(".leg-details .leg-alerts-title"), /margin: 0 0 4px; font-size: 14px; font-weight: 700;/);
});
