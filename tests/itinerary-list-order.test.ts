// "Other options" in the route list (owner, 2026-12-16): the cards come by cycling, least first,
// labelled or not (lib/profiles.ts cyclingOrder); the heading starts at the later trains only.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Place } from "../lib/contract";
import { componentHarness } from "./component-harness";

const T0 = Date.parse("2026-12-17T09:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const a: Place = { id: "a", kind: "address", name: "Musterweg 1", lat: 52.5, lon: 13 };
const b: Place = { id: "b", kind: "address", name: "Beispielweg 2", lat: 52.51, lon: 13.01 };
const card = (line: string | null, endMin: number, extra: Partial<Itinerary> = {}): Itinerary => ({
  startTime: iso(0),
  endTime: iso(endMin),
  durationSec: endMin * 60,
  transfers: 0,
  legs: [
    { mode: "BIKE", from: a, to: b, startTime: iso(0), endTime: iso(2), durationSec: 120, realTime: false, geometry: [[13, 52.5], [13.01, 52.51]] },
    ...(line
      ? [{ mode: "TRANSIT" as const, lineName: line, from: a, to: b, startTime: iso(2), endTime: iso(endMin), durationSec: (endMin - 2) * 60, realTime: false, geometry: [[13, 52.5], [13.01, 52.51]] as [number, number][] }]
      : []),
  ],
  ...extra,
});

function rendered(itineraries: Itinerary[]) {
  const host = componentHarness("ItineraryList", "ItineraryList", {
    "./PlatformBadge": { PlatformBadge: "PlatformBadge" },
  });
  const tree = host.render({
    itineraries,
    selected: 0,
    open: null,
    onOpen() {},
    onStart() {},
    onNewRoute() {},
    onFocusLeg() {},
    ticket: "none",
    avoid: [],
    elevators: "any",
    onOpenSettings() {},
  });
  // The list's items, in order: "heading" for Other options, else the card's first line.
  const items: unknown[] = tree.props.children.flat();
  return items.map((li: any) => (li.key === "other-options" ? "heading" : li.key));
}

test("Other options begins at the first later train, not at the first card without a label", () => {
  const least = card("S9", 24, { profiles: ["least"], vsFastest: { cyclingSec: -400, laterSec: 240, transfers: 0, arriveBy: false } });
  const middle = card("S3", 22, { vsFastest: { cyclingSec: -200, laterSec: 120, transfers: 0, arriveBy: false } });
  const fastest = card("S5", 20, { profiles: ["fastest"] });
  const later = card("RE1", 39, { later: true, vsFastest: { cyclingSec: -600, laterSec: 1140, transfers: 0, arriveBy: false } });
  const ride = card(null, 30, { profiles: ["most"], vsFastest: { cyclingSec: 1080, laterSec: 600, transfers: 0, arriveBy: false } });
  const keys = rendered([least, middle, fastest, later, ride]);
  assert.equal(keys.length, 6);
  assert.equal(keys.indexOf("heading"), 3);
  // Nothing later: no heading at all.
  assert.equal(rendered([least, middle, fastest, ride]).includes("heading"), false);
});

test("a ticket ending before the trip doesn't make the card's zone chip say Zone C", () => {
  const host = componentHarness("ItineraryList", "ItineraryList", { "./PlatformBadge": { PlatformBadge: "PlatformBadge" } });
  const textOf = (node: any): string =>
    node === null || node === undefined || typeof node === "boolean"
      ? ""
      : typeof node === "string" || typeof node === "number"
        ? String(node)
        : Array.isArray(node)
          ? node.map(textOf).join("")
          : textOf(node.props?.children);
  const props = { selected: 0, open: null, onOpen() {}, onStart() {}, onNewRoute() {}, onFocusLeg() {}, avoid: [], elevators: "any", onOpenSettings() {} };
  // Within zone AB, an AB ticket whose last day is before the trip.
  const text = textOf(host.render({ ...props, itineraries: [card("S9", 20, { fareZone: "AB" })], ticket: "AB", ticketTo: "2026-12-16" }));
  assert.doesNotMatch(text, /Zone C/);
});
