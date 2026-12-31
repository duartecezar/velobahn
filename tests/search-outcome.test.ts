// D11 (v0.9.1): what a search came to is said once, by one polite status under Find route, never
// by the list: "Searching…", then "{n} routes found." or the empty or error text, which are also
// shown. Opening a card or a cobblestone option later says nothing again; idle is silent.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { Itinerary, Place, PlanResponse } from "../lib/contract";
import { ApiRequestError } from "../lib/api-client";
import { componentHarness } from "./component-harness";

const T0 = Date.parse("2026-12-17T09:00:00Z");
const iso = (min: number) => new Date(T0 + min * 60_000).toISOString();
const from: Place = { id: "start", kind: "address", name: "Musterweg 1", lat: 52.5, lon: 13 };
const to: Place = { id: "end", kind: "address", name: "Beispielweg 2", lat: 52.51, lon: 13.01 };
const ride = (min: number): Itinerary => ({
  startTime: iso(0),
  endTime: iso(min),
  durationSec: min * 60,
  transfers: 0,
  legs: [{ mode: "BIKE", from, to, startTime: iso(0), endTime: iso(min), durationSec: min * 60, realTime: false, geometry: [[13, 52.5], [13.01, 52.51]] }],
});

function setup(t: TestContext, online = true) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: T0 });
  const data = new Map<string, string>();
  const globals = {
    localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) },
    document: { addEventListener() {}, removeEventListener() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    navigator: { onLine: online },
  };
  const restore: (() => void)[] = [];
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restore.push(() => (old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key)));
  }
  let answer: { resolve: (r: PlanResponse) => void; reject: (e: unknown) => void } | null = null;
  const children = ["AddressInput", "HistorySheet", "ItineraryList", "SavedPlacesSheet", "ReportSheet", "SettingsSheet", "StationSheet", "TicketReminder", "TimeControl", "WeatherChip"];
  const host = componentHarness("Planner", "Planner", {
    ...Object.fromEntries(children.map((name) => [`./${name}`, { [name]: name }])),
    "./station-card": { stationPlace: () => to },
    "./RouteMap": { RouteMap: "RouteMap", BERLIN: [13.4, 52.5] },
    "./TripPanel": { TripPanel: "TripPanel", askCompassPermission: async () => {} },
    "./use-wake-lock": { useWakeLock: () => "off" },
    "./use-where-i-am": { useWhereIAm: () => null },
    "@/lib/api-client": {
      ApiRequestError,
      plan: () => new Promise<PlanResponse>((resolve, reject) => (answer = { resolve, reject })),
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
  let tree = host.render({});
  const inputs = () => {
    const out: any[] = [];
    const walk = (n: any): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      if (n.type === "AddressInput") out.push(n.props);
      walk(n.props?.children);
    };
    walk(tree);
    return out;
  };
  const node = (match: (n: any) => boolean) => {
    let found: any = null;
    const walk = (n: any): void => {
      if (found || !n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      if (match(n)) found = n;
      else walk(n.props?.children);
    };
    walk(tree);
    return found;
  };
  const statuses = () => {
    const out: any[] = [];
    const walk = (n: any): void => {
      if (!n || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      if (n.props?.role === "status" || n.props?.["aria-live"]) out.push(n.props);
      walk(n.props?.children);
    };
    walk(tree);
    return out;
  };
  const render = () => (tree = host.render({}));
  const flush = async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
    render();
  };
  return {
    host,
    render,
    flush,
    statuses,
    outcome: () => node((n) => n.type === "p" && n.props?.role === "status" && n.props?.["aria-atomic"] === "true")?.props,
    results: () => node((n) => n.type === "section" && n.props?.className === "results")?.props,
    places(a: Place | null, b: Place | null) {
      const [fromInput, toInput] = inputs();
      fromInput.onChange(a);
      render();
      inputs()[1].onChange(b);
      render();
    },
    submit: () => {
      node((n) => n.type === "form").props.onSubmit({ preventDefault() {} });
      render();
    },
    answer: () => answer!,
  };
}

test("D11: idle is silent; the results are browsable but not live; one atomic polite status", (t) => {
  const s = setup(t);
  assert.equal(s.outcome().children, "");
  assert.equal(s.outcome().className, "sr-only");
  assert.equal(s.results()["aria-live"], undefined, "the list is not a live region");
  assert.deepEqual(s.statuses().filter((p) => p["aria-atomic"] === "true").length, 1);
});

test("D11: a delayed search: 'Searching…' with Find route disabled, then '{n} routes found.' once; a later change to the list says nothing", async (t) => {
  const s = setup(t);
  s.places(from, to);
  s.host.button("Bike only").onClick();
  s.render();
  s.submit();
  assert.equal(s.outcome().children, "Searching…");
  assert.equal(s.host.button("Searching…").disabled, true);
  s.answer().resolve({ itineraries: [ride(20), ride(25), ride(30)] });
  await s.flush();
  const shown = s.host.find("ItineraryList").itineraries.length;
  assert.equal(shown, 3);
  assert.equal(s.outcome().children, "3 routes found.");
  assert.equal(s.outcome().className, "sr-only", "heard, not shown: the cards show it");
  // Opening a card changes the list's props, not the status.
  s.host.find("ItineraryList").onOpen(1);
  s.render();
  assert.equal(s.outcome().children, `${shown} routes found.`);
});

test("D11: one route: '1 route found.'", async (t) => {
  const s = setup(t);
  s.places(from, to);
  s.host.button("Bike only").onClick();
  s.render();
  s.submit();
  s.answer().resolve({ itineraries: [ride(20)] });
  await s.flush();
  assert.equal(s.outcome().children, "1 route found.");
});

test("D11: no route: shown and said, in the text colour", async (t) => {
  const s = setup(t);
  s.places(from, to);
  s.submit();
  s.answer().resolve({ itineraries: [] });
  await s.flush();
  assert.equal(s.outcome().children, "No route found. Try another time.");
  assert.equal(s.outcome().className, "search-outcome");
  s.host.button("Bike only").onClick();
  s.render();
  s.submit();
  s.answer().resolve({ itineraries: [] });
  await s.flush();
  assert.equal(s.outcome().children, "No bike route found. Try Bike + train.");
});

test("D11: offline: 'You’re offline. Reconnect and tap Find route.', in red; the places stay; Find route tries again", async (t) => {
  const s = setup(t, false);
  s.places(from, to);
  s.submit();
  s.answer().reject(new ApiRequestError("Could not reach the server. Check your connection.", "network"));
  await s.flush();
  assert.equal(s.outcome().children, "You’re offline. Reconnect and tap Find route.");
  assert.equal(s.outcome().className, "search-outcome error");
  s.submit();
  assert.equal(s.outcome().children, "Searching…", "the retry is the same button, with the same places");
  s.answer().resolve({ itineraries: [ride(20)] });
  await s.flush();
  assert.match(s.outcome().children, /found\.$/);
});

test("D11: a server's own error keeps its words", async (t) => {
  const s = setup(t);
  s.places(from, to);
  s.submit();
  s.answer().reject(new ApiRequestError("Too many searches today. Try again tomorrow.", "rate_limited"));
  await s.flush();
  assert.equal(s.outcome().children, "Too many searches today. Try again tomorrow.");
  assert.equal(s.outcome().className, "search-outcome error");
});

test("D11: a missing place: its own words, shown and said", (t) => {
  const s = setup(t);
  s.places(from, null);
  s.submit();
  assert.equal(s.outcome().children, "Choose a destination first: tap a saved place, or pick an address from the list.");
  assert.equal(s.outcome().className, "search-outcome error");
});

test("D11: with less motion, the selected card jumps; chevrons snap; the arrival and copy notes don't fade", () => {
  const source = readFileSync(new URL("../components/ItineraryList.tsx", import.meta.url), "utf8");
  assert.match(source, /scrollToSelected\(listRef\.current, reducedMotion\(\)\);/, "the selection scroll asks the phone (tests/select-route-scroll.test.ts)");
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.leg-chevron \{ transition: none; \} \.arrived, \.arrived\.paused, \.swipe-copied \{ animation: none; \} \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.trip-banner\.pulse \{ animation: none; \} \}/, "the pulse stays off");
  assert.match(css, /\.search-outcome \{ margin: 8px 0 0; color: var\(--fg\); font-size: 15px; line-height: 1\.4; \}/);
});
