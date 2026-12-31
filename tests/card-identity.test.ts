// Review of v0.9.1 (D10): a route card keeps one identity for the life of a search. Moved to its
// station's elevator, a route leaves at 08:13:24 instead of 08:13:00 (still 08:13 on the card); its
// card used to be keyed by that time, so the header was rebuilt and keyboard focus fell to the page:
// Enter opened Fastest, and a second Enter could not close it. A later Fewer cobblestones option is
// another card, with its own identity. Ranking, labels and order are untouched.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import * as identity from "../lib/card-identity";
import { cardId, sameCard } from "../lib/card-identity";
import type { Itinerary, Place, PlanResponse } from "../lib/contract";
import { ApiRequestError } from "../lib/api-client";
import { componentHarness } from "./component-harness";

const from: Place = { id: "start", kind: "address", name: "Musterweg 1", lat: 52.5, lon: 13 };
const to: Place = { id: "end", kind: "address", name: "Beispielweg 2", lat: 52.51, lon: 13.01 };
const at = (clock: string) => `2027-01-11T${clock}+01:00`;
const ride = (start: string, end: string, profiles?: string[]): Itinerary => ({
  startTime: at(start),
  endTime: at(end),
  durationSec: (Date.parse(at(end)) - Date.parse(at(start))) / 1000,
  transfers: 0,
  ...(profiles ? { profiles: profiles as Itinerary["profiles"] } : {}),
  legs: [{ mode: "BIKE", from, to, startTime: at(start), endTime: at(end), durationSec: 60, realTime: false, geometry: [[13, 52.5], [13.01, 52.51]] }],
});
const moved = (it: Itinerary): Itinerary => ({ ...it, startTime: at("08:13:24"), legs: it.legs.map((l, j) => (j === 0 ? { ...l, startTime: at("08:13:24") } : l)) });

test("card identity: given once, carried to the route that replaces it, new for any other route", () => {
  const fastest = ride("08:13:00", "08:40:00");
  const other = ride("08:13:00", "08:40:00");
  assert.equal(cardId(fastest), cardId(fastest), "stable");
  assert.notEqual(cardId(other), cardId(fastest), "equal times are still two cards");
  const shifted = moved(fastest);
  assert.equal(sameCard(fastest, shifted), shifted, "the route itself is unchanged");
  assert.equal(cardId(shifted), cardId(fastest), "moved to the elevator: the same card");
  const cobbles = { ...fastest, legs: fastest.legs.map((l) => ({ ...l })) };
  assert.notEqual(cardId(cobbles), cardId(fastest), "a later cobblestone option: its own card");
});

// --- The list: the header's element is kept --------------------------------------------------------

function list(itineraries: Itinerary[], selected: number, open: number | null) {
  const host = componentHarness("ItineraryList", "ItineraryList", {
    "./PlatformBadge": { PlatformBadge: "PlatformBadge" },
    "@/lib/card-identity": identity,
    "@/lib/api-client": { trainStatus: async () => ({ status: "unknown" }), departures: async () => ({ departures: [] }), askOtherTrains: async () => [] },
  });
  const props = { itineraries, selected, open, onOpen() {}, onStart() {}, onNewRoute() {}, onFocusLeg() {}, ticket: "none", avoid: [], elevators: "any", onOpenSettings() {} };
  const tree: any = host.render(props);
  const cards: any[] = [];
  const walk = (n: any): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.type === "li" && String(n.props.className).startsWith("itinerary")) cards.push(n);
    walk(n.props?.children);
  };
  walk(tree);
  const head = (card: any) => [card.props.children].flat().find((c: any) => c?.props?.className === "itinerary-head").props;
  return { keys: cards.map((c) => c.key), heads: cards.map(head) };
}

test("D10: moved to its elevator, the open Fastest keeps its key, so its header (and focus) stays; one current route", () => {
  const fastest = ride("08:13:00", "08:40:00", ["fastest"]);
  const least = ride("08:20:00", "08:52:00", ["least"]);
  const most = ride("08:05:00", "08:41:00", ["most"]);
  const before = list([fastest, least, most], 0, 0);
  const after = list([sameCard(fastest, moved(fastest)), least, most], 0, 0);
  assert.deepEqual(after.keys, before.keys, "the same three cards, in the same order");
  assert.equal(after.heads[0]["aria-expanded"], true, "Enter opened it");
  assert.deepEqual(after.heads.map((h) => h["aria-current"]), [true, undefined, undefined], "exactly one current route");
  const closed = list([sameCard(fastest, moved(fastest)), least, most], 0, null);
  assert.equal(closed.heads[0]["aria-expanded"], false, "a second Enter closes it");
  assert.deepEqual(closed.keys, before.keys);
  assert.equal(closed.heads.filter((h) => h["aria-current"] === true).length, 1);
});

test("D10: a later cobblestone option is a card of its own; the others keep theirs", () => {
  const fastest = ride("08:13:00", "08:40:00", ["fastest"]);
  const most = ride("08:05:00", "08:41:00", ["most"]);
  const before = list([fastest, most], 1, null);
  const option = { ...most, legs: most.legs.map((l) => ({ ...l })) };
  const after = list([fastest, most, option], 1, null);
  assert.deepEqual(after.keys.slice(0, 2), before.keys);
  assert.equal(new Set(after.keys).size, 3, "three distinct cards");
});

// --- The planner: the elevator update carries the identity -------------------------------------------

function planner(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse(at("08:00:00")) });
  const data = new Map<string, string>();
  const globals = {
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) },
    document: { addEventListener() {}, removeEventListener() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    navigator: { onLine: true },
  };
  const restore: (() => void)[] = [];
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restore.push(() => (old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key)));
  }
  let answer: ((r: PlanResponse) => void) | null = null;
  const children = ["AddressInput", "HistorySheet", "ItineraryList", "SavedPlacesSheet", "ReportSheet", "SettingsSheet", "StationSheet", "TicketReminder", "TimeControl", "WeatherChip"];
  const host = componentHarness("Planner", "Planner", {
    ...Object.fromEntries(children.map((name) => [`./${name}`, { [name]: name }])),
    "./station-card": { stationPlace: () => to },
    "./RouteMap": { RouteMap: "RouteMap", BERLIN: [13.4, 52.5] },
    "./TripPanel": { TripPanel: "TripPanel", askCompassPermission: async () => {} },
    "./use-wake-lock": { useWakeLock: () => "off" },
    "./use-where-i-am": { useWhereIAm: () => null },
    "@/lib/card-identity": identity,
    // Every route has an elevator leg; moving it there makes the route leave 24 s later.
    "@/lib/elevator-legs": { elevatorLegs: () => [0], viaElevators: async (it: Itinerary) => moved(it) },
    "@/lib/api-client": {
      ApiRequestError,
      plan: () => new Promise<PlanResponse>((resolve) => (answer = resolve)),
      bikeRoute: async () => null,
      compareWithoutBike: async () => ({ minutes: 30 }),
      elevatorRoute: async () => null,
      reverseGeocode: async () => null,
      trainStatus: async () => ({ status: "unknown" }),
    },
  });
  t.after(() => {
    host.unmount();
    restore.forEach((fn) => fn());
  });
  let tree: any = host.render({});
  const find = (type: string) => {
    const out: any[] = [];
    const walk = (n: any): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      if (n.type === type) out.push(n);
      walk(n.props?.children);
    };
    walk(tree);
    return out;
  };
  const render = () => (tree = host.render({}));
  return { host, render, find, answer: () => answer! };
}

test("D10: the planner gives the route moved to its elevator the card it replaced; selection, opening and order stay", async (t) => {
  const p = planner(t);
  const [fromInput] = p.find("AddressInput");
  fromInput.props.onChange(from);
  p.render();
  p.find("AddressInput")[1].props.onChange(to);
  p.render();
  p.host.button("Bike only").onClick();
  p.render();
  p.find("form")[0].props.onSubmit({ preventDefault() {} });
  p.render();
  const fastest = ride("08:13:00", "08:40:00");
  const other = ride("08:20:00", "08:52:00");
  p.answer()({ itineraries: [fastest, other] });
  for (let i = 0; i < 6; i++) await Promise.resolve();
  p.render();
  const shown = p.find("ItineraryList")[0].props.itineraries as Itinerary[];
  const ids = shown.map(cardId);
  p.find("ItineraryList")[0].props.onOpen(0);
  for (let i = 0; i < 6; i++) await Promise.resolve();
  p.render();
  const list = p.find("ItineraryList")[0].props;
  assert.equal(list.itineraries[0].startTime, at("08:13:24"), "the route moved to its elevator");
  assert.notEqual(list.itineraries[0], shown[0]);
  assert.deepEqual(list.itineraries.map(cardId), ids, "the same cards, in the same order");
  assert.equal(list.selected, 0);
  assert.equal(list.open, 0);
});
