// The control above the route cards (owner, 2026-12-16): the cards keep their order (least cycling
// first, lib/profiles.ts), and the control only chooses which card is selected and drawn on the map.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Place } from "../lib/contract";
import { startLog } from "../lib/history";
import { componentHarness } from "./component-harness";

const T0 = Date.parse("2026-12-17T09:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const from: Place = { id: "start", kind: "address", name: "Musterweg 1", lat: 52.5, lon: 13 };
const to: Place = { id: "end", kind: "address", name: "Beispielweg 2", lat: 52.51, lon: 13.01 };
const card = (line: string, endMin: number, profiles: Itinerary["profiles"]): Itinerary => ({
  startTime: iso(0),
  endTime: iso(endMin),
  durationSec: endMin * 60,
  transfers: 0,
  profiles,
  legs: [
    { mode: "BIKE", from, to, startTime: iso(0), endTime: iso(2), durationSec: 120, realTime: false, geometry: [[13, 52.5], [13.001, 52.501]] },
    { mode: "TRANSIT", lineName: line, from, to, startTime: iso(2), endTime: iso(endMin), durationSec: (endMin - 2) * 60, realTime: false, geometry: [[13.001, 52.501], [13.01, 52.51]] },
  ],
});
const least = card("S9", 24, ["least"]);
const fastest = card("S5", 20, ["fastest"]);
const ride = { ...card("-", 30, ["most"]), legs: [card("-", 30, undefined).legs[0]] };

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 + 60_000 });
  const trip = { itinerary: least, itineraries: [least, fastest, ride], selected: 0, from, to, log: startLog("Start", "End", T0) };
  const data = new Map([["bike.trip", JSON.stringify(trip)]]);
  const globals = {
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) },
    document: { addEventListener() {}, removeEventListener() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    navigator: {},
  };
  const restore: (() => void)[] = [];
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restore.push(() => { if (old) Object.defineProperty(globalThis, key, old); else Reflect.deleteProperty(globalThis, key); });
  }
  const children = ["AddressInput", "HistorySheet", "ItineraryList", "SavedPlacesSheet", "ReportSheet", "SettingsSheet", "StationSheet", "TicketReminder", "TimeControl", "WeatherChip"];
  const host = componentHarness("Planner", "Planner", {
    ...Object.fromEntries(children.map((name) => [`./${name}`, { [name]: name }])),
    "./station-card": { stationPlace: () => to },
    "./RouteMap": { RouteMap: "RouteMap", BERLIN: [13.4, 52.5] },
    "./TripPanel": { TripPanel: "TripPanel", askCompassPermission: async () => {} },
    "./use-wake-lock": { useWakeLock: () => "off" },
    "./use-where-i-am": { useWhereIAm: () => null },
    "@/lib/api-client": { compareWithoutBike: async () => ({ minutes: 30 }) },
  });
  t.after(() => { host.unmount(); restore.forEach((fn) => fn()); });
  host.render({});
  // Ending the restored trip leaves its route cards on the list.
  host.find("TripPanel").onEnd();
  const tree = host.render({});
  return { host, tree };
}

/** The first element in the tree that `match` accepts. */
function findNode(node: any, match: (n: any) => boolean): any {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) return node.map((n) => findNode(n, match)).find(Boolean) ?? null;
  if (match(node)) return node;
  return findNode(node.props?.children, match);
}
const lineOf = (it: Itinerary) => it.legs.find((l) => l.mode === "TRANSIT")?.lineName ?? "ride";

test("the control over the route cards is labelled Select route", (t) => {
  const { tree } = setup(t);
  const label = findNode(tree, (n) => n.props?.id === "show-first-label");
  assert.equal(label.props.children, "Select route");
  const group = findNode(tree, (n) => n.props?.role === "radiogroup" && n.props["aria-labelledby"] === "show-first-label");
  assert.ok(group, "the radiogroup is named by the visible label");
});

test("Select route chooses the card with that profile and never reorders the cards", (t) => {
  const { host } = setup(t);
  host.button("Fastest").onClick();
  host.render({});
  let list = host.find("ItineraryList");
  assert.deepEqual(list.itineraries.map(lineOf), ["S9", "S5", "ride"]);
  assert.equal(list.selected, 1);
  host.button("Most cycling").onClick();
  host.render({});
  list = host.find("ItineraryList");
  assert.deepEqual(list.itineraries.map(lineOf), ["S9", "S5", "ride"]);
  assert.equal(list.selected, 2);
});

test("D10: How and Select route: one Tab stop each, on the checked choice; arrows choose without reordering", async (t) => {
  const { host, tree } = setup(t);
  const { onRadioKey } = await import("../components/radio");
  for (const name of ["How", "show-first-label"]) {
    const group = findNode(tree, (n) => n.props?.role === "radiogroup" && (n.props["aria-label"] === name || n.props["aria-labelledby"] === name));
    const radios: any[] = [];
    findNode(group, (n) => (n.props?.role === "radio" && radios.push(n.props), false));
    assert.ok(radios.length >= 2, name);
    assert.deepEqual(radios.map((r) => r.tabIndex), radios.map((r) => (r["aria-checked"] ? 0 : -1)), `${name}: only the checked one is a Tab stop`);
    assert.equal(radios.filter((r) => r.tabIndex === 0).length, 1, name);
    for (const r of radios) assert.equal(r.onKeyDown, onRadioKey, name);
  }
  // An arrow key is a click on the neighbour: the same handler as tapping it.
  host.button("Fastest").onClick();
  host.render({});
  assert.deepEqual(host.find("ItineraryList").itineraries.map(lineOf), ["S9", "S5", "ride"]);
});
