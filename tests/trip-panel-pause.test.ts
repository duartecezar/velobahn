import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ApiRequestError } from "../lib/api-client";
import { DEFAULT_SETTINGS } from "../lib/settings";
import type { Itinerary, PlanRequest } from "../lib/contract";
import { componentHarness } from "./component-harness";

const T0 = Date.parse("2026-11-20T09:00:00Z");
const itinerary: Itinerary = {
  startTime: new Date(T0).toISOString(), endTime: new Date(T0 + 600_000).toISOString(), durationSec: 600, transfers: 0,
  legs: [{ mode: "BIKE", from: { name: "Start", lat: 52.5, lon: 13 }, to: { name: "End", lat: 52.5, lon: 13.03 },
    startTime: new Date(T0).toISOString(), endTime: new Date(T0 + 600_000).toISOString(), durationSec: 600,
    realTime: false, geometry: [[13, 52.5], [13.03, 52.5]] }],
};
function setup(t: TestContext, route = itinerary) {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: T0 });
  let gps: PositionCallback = () => {};
  const globals: Record<string, unknown> = {
    document: { addEventListener() {}, removeEventListener() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    navigator: { geolocation: { watchPosition(fn: PositionCallback) { gps = fn; return 1; }, clearWatch() {} } },
  };
  const restore: (() => void)[] = [];
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restore.push(() => { if (previous) Object.defineProperty(globalThis, key, previous); else Reflect.deleteProperty(globalThis, key); });
  }
  const requests: { resolve: (value: { itineraries: Itinerary[] }) => void; reject: (e: Error) => void; signal: AbortSignal; request: PlanRequest }[] = [];
  const host = componentHarness("TripPanel", "TripPanel", {
    "@/lib/api-client": { ApiRequestError, plan: (request: PlanRequest, signal: AbortSignal) => new Promise((resolve, reject) => requests.push({ resolve, reject, signal, request })) },
    "./ItineraryList": { ModeSign: () => null, trainName: () => "Train" },
    "./PlatformBadge": { PlatformBadge: () => null },
    "./ManeuverGlyph": { ManeuverGlyph: () => null },
  });
  const rerouted: Itinerary[] = [];
  const props = {
    itinerary: route, settings: { ...DEFAULT_SETTINGS, speedKmh: 18, avoid: ["regional" as const] }, destination: { ...itinerary.legs[0].to, id: "end", kind: "address" },
    clock: { startedAt: T0, plannedMs: 600_000, pausedAt: undefined as number | undefined },
    following: true, wake: "on", onPosition() {}, onArrive() {}, onEnd() {}, onRecenter() {},
    onReroute(next: Itinerary) { rerouted.push(next); },
    onPause() { props.clock = { ...props.clock, pausedAt: Date.now() }; },
    onResume() { props.clock = { ...props.clock, pausedAt: undefined }; },
  };
  const render = () => host.render(props);
  render();
  t.after(() => { host.unmount(); restore.forEach((fn) => fn()); });
  const fix = () => { gps({ coords: { longitude: 13.01, latitude: 52.503, accuracy: 8, speed: 4, heading: 90 } } as GeolocationPosition); render(); };
  const click = (label: string) => { host.button(label).onClick(); render(); };
  fix();
  return { host, requests, rerouted, render, fix, click };
}

for (const outcome of ["success", "failure"] as const) {
  test(`Pause then Resume discards a late reroute ${outcome} and releases the old request`, async (t) => {
    const h = setup(t);
    h.click("New route");
    assert.equal(h.requests.length, 1);
    h.click("Pause trip");
    h.click("Resume");
    h.click("New route");
    assert.equal(h.requests.length, 2, "the old inFlight must not block Resume");
    assert.equal(h.requests[0].signal.aborted, true);
    if (outcome === "success") h.requests[0].resolve({ itineraries: [itinerary] });
    else h.requests[0].reject(new ApiRequestError("limit", "rate_limited"));
    await Promise.resolve(); await Promise.resolve();
    h.render();
    assert.equal(h.rerouted.length, 0, "the pre-pause route cannot be applied after Resume");
    // The old finally must not mark the new request idle: automatic rerouting stays blocked.
    t.mock.timers.tick(35_000);
    h.fix();
    assert.equal(h.requests.length, 2);
    h.requests[1].resolve({ itineraries: [itinerary] });
    await Promise.resolve(); await Promise.resolve();
    h.render();
    assert.deepEqual(h.rerouted, [itinerary]);
  });
}


test("rerouting uses the current settings even when browser storage is unavailable", (t) => {
  const route = { ...itinerary, legs: [...itinerary.legs, { ...itinerary.legs[0], mode: "TRANSIT" as const, transitMode: "SUBURBAN" }] };
  const h = setup(t, route);
  h.click("New route");
  assert.equal(h.requests[0].request.speedKmh, 18);
  assert.deepEqual(h.requests[0].request.avoid, ["regional"]);
});
