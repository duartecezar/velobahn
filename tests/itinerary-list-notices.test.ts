// An opened route card (v0.7.0): the BVG answer that brings a train's platform, asked when the card
// opens, also brings its warnings; they join that leg's Notices after Transitous' alerts, a text
// already there not twice. No call more. Public stations; the train and the notices are made up.
import assert from "node:assert/strict";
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
  alerts: ["Elevator to platform 2 out of service."],
};
const card: Itinerary = { startTime: iso(6), endTime: iso(24), durationSec: 18 * 60, transfers: 0, legs: [s41] };

test("an opened card: the BVG's warnings for a train join that leg's Notices, once each", async () => {
  const asked: string[] = [];
  const check: TrainCheck = {
    status: "running",
    notices: [
      { id: "1", summary: "No Stop: S Westend", text: "S41: the train does not stop at S Westend towards Gesundbrunnen." },
      { id: "2", summary: "Lift", text: "Elevator to platform 2 out of service" },
    ],
  };
  const host = componentHarness("ItineraryList", "ItineraryList", {
    "./PlatformBadge": { PlatformBadge: "PlatformBadge" },
    "@/lib/api-client": {
      trainStatus: async (leg: Leg, purpose: string) => (asked.push(`${leg.lineName}:${purpose}`), check),
      departures: async () => [],
      askOtherTrains: async () => [],
    },
  });
  const props = { itineraries: [card], selected: 0, open: 0, onOpen() {}, onStart() {}, onNewRoute() {}, onFocusLeg() {}, ticket: "none", avoid: [], elevators: "any", onOpenSettings() {} };
  host.render(props);
  for (let i = 0; i < 4; i++) await Promise.resolve();
  const tree = host.render(props);
  assert.deepEqual(asked, ["S41:platform"], "the card's one platform question, no other");
  const find = (node: any): any => {
    if (!node || typeof node !== "object") return null;
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (node.props?.leg === s41 && node.props?.details) return node.props.details;
    return find(node.props?.children);
  };
  const details = find(tree);
  assert.ok(details, "the train leg's details");
  const textOf = (node: any): string =>
    node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : Array.isArray(node) ? node.map(textOf).join("|") : textOf(node.props?.children);
  const notices = (() => {
    const list = (node: any): any => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) return node.map(list).find(Boolean);
      if (node.props?.["aria-label"] === "Notices") return node;
      return list(node.props?.children);
    };
    return list(details.type(details.props));
  })();
  assert.deepEqual(textOf(notices).split("|").filter(Boolean), [
    "Elevator to platform 2 out of service.",
    "S41: the train does not stop at S Westend towards Gesundbrunnen.",
  ]);
});

test("an opened card: a bus that replaces the train is the leg's first notice, from the same one question (v0.7.1)", async () => {
  const asked: string[] = [];
  const check: TrainCheck = { status: "unknown", replacementBus: true };
  const host = componentHarness("ItineraryList", "ItineraryList", {
    "./PlatformBadge": { PlatformBadge: "PlatformBadge" },
    "@/lib/api-client": {
      trainStatus: async (leg: Leg, purpose: string) => (asked.push(`${leg.lineName}:${purpose}`), check),
      departures: async () => [],
      askOtherTrains: async () => [],
    },
  });
  const props = { itineraries: [card], selected: 0, open: 0, onOpen() {}, onStart() {}, onNewRoute() {}, onFocusLeg() {}, ticket: "none", avoid: [], elevators: "any", onOpenSettings() {} };
  host.render(props);
  for (let i = 0; i < 4; i++) await Promise.resolve();
  const tree = host.render(props);
  assert.deepEqual(asked, ["S41:platform"], "the card's one platform question, no other");
  const find = (node: any, match: (n: any) => boolean): any => {
    if (!node || typeof node !== "object") return null;
    if (Array.isArray(node)) return node.map((n) => find(n, match)).find(Boolean);
    if (match(node)) return node;
    return find(node.props?.children, match);
  };
  const details = find(tree, (n) => n.props?.leg === s41 && n.props?.details)?.props.details;
  assert.ok(details, "the train leg's details");
  const textOf = (node: any): string =>
    node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : Array.isArray(node) ? node.map(textOf).join("|") : textOf(node.props?.children);
  const notices = find(details.type(details.props), (n) => n.props?.["aria-label"] === "Notices");
  assert.deepEqual(textOf(notices).split("|").filter(Boolean), [
    "Replacement bus instead of the S41. Bikes may not be allowed.",
    "Elevator to platform 2 out of service.",
  ]);
});
