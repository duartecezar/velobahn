// The trip screen (components/TripPanel.tsx) driven by fixes and the clock, with the component's own
// handlers and effects (tests/component-harness.ts), the BVG answering with a given list of trains.
import type { TestContext } from "node:test";
import { ApiRequestError } from "../lib/api-client";
import type { Itinerary, OtherTrain, Place } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { componentHarness } from "./component-harness";

export function tripScreen(
  t: TestContext,
  o: { itinerary: Itinerary; destination: Place; startMs: number; trains?: OtherTrain[]; plannedArrivalMs?: number },
) {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: o.startMs });
  let gps: PositionCallback = () => {};
  const globals: Record<string, unknown> = {
    document: { addEventListener() {}, removeEventListener() {} },
    window: { addEventListener() {}, removeEventListener() {} },
    navigator: { geolocation: { watchPosition: (fn: PositionCallback) => ((gps = fn), 1), clearWatch() {} } },
  };
  const restore: (() => void)[] = [];
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    restore.push(() => (previous ? Object.defineProperty(globalThis, key, previous) : Reflect.deleteProperty(globalThis, key)));
  }
  const host = componentHarness("TripPanel", "TripPanel", {
    "@/lib/api-client": {
      ApiRequestError,
      plan: () => new Promise(() => {}),
      askOtherTrains: () => Promise.resolve(o.trains ?? []),
      trainStatus: () => Promise.resolve({ status: "running" }),
    },
    "./ItineraryList": { ModeSign: () => null, trainName: () => "Train" },
    "./PlatformBadge": { PlatformBadge: () => null },
    "./ManeuverGlyph": { ManeuverGlyph: () => null },
  });
  const arrived: ({ atMs: number } | undefined)[] = [];
  let ended = 0;
  const props = {
    itinerary: o.itinerary,
    settings: DEFAULT_SETTINGS,
    destination: o.destination,
    clock: {
      startedAt: o.startMs,
      plannedMs: o.itinerary.durationSec * 1000,
      pausedAt: undefined as number | undefined,
      ...(o.plannedArrivalMs !== undefined ? { plannedArrivalMs: o.plannedArrivalMs } : {}),
    },
    following: true,
    wake: "on",
    onPosition() {},
    onArrive(whilePaused?: { atMs: number }) {
      arrived.push(whilePaused);
    },
    onEnd() {
      ended++;
    },
    onRecenter() {},
    onReroute() {},
    onPause() {
      props.clock = { ...props.clock, pausedAt: Date.now() };
    },
    onResume() {
      props.clock = { ...props.clock, pausedAt: undefined };
    },
  };
  const render = () => host.render(props);
  render();
  t.after(() => {
    host.unmount();
    restore.forEach((fn) => fn());
  });
  // Lets the BVG's answers in, then draws again.
  const settle = async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve();
    render();
  };
  return {
    arrived,
    ended: () => ended,
    async fix([lon, lat]: LonLat, accuracy = 15, speed: number | null = 0, takenAt = Date.now()) {
      gps({ timestamp: takenAt, coords: { longitude: lon, latitude: lat, accuracy, speed, heading: null } } as unknown as GeolocationPosition);
      await settle();
    },
    async at(ms: number) {
      t.mock.timers.tick(ms - Date.now());
      await settle();
    },
    async click(label: string) {
      host.button(label).onClick();
      await settle();
    },
    /** All the text on the trip screen, in order. */
    text() {
      const out: string[] = [];
      const walk = (node: any): void => {
        if (node == null || typeof node === "boolean") return;
        if (typeof node === "string" || typeof node === "number") return void out.push(String(node));
        if (Array.isArray(node)) return node.forEach(walk);
        walk(node.props?.children);
      };
      walk(render());
      return out.join(" ").replace(/\s+/g, " ");
    },
  };
}
