// The trip screen (components/TripPanel.tsx) driven by fixes and the clock, with the component's own
// handlers and effects (tests/component-harness.ts), the BVG answering with a given list of trains.
import type { TestContext } from "node:test";
import { ApiRequestError } from "../lib/api-client";
import type { ElevatorOut, Itinerary, Leg, OtherTrain, Place, PlanRequest, PlanResponse, StationCheck, StationLeg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { DEFAULT_SETTINGS, type Settings } from "../lib/settings";
import type { Station } from "../lib/stayed-on";
import type { TrainNotices } from "../lib/train-notices";
import type { TrainCheck } from "../lib/train-status";
import { componentHarness } from "./component-harness";

export function tripScreen(
  t: TestContext,
  o: {
    itinerary: Itinerary;
    destination: Place;
    startMs: number;
    trains?: OtherTrain[];
    plannedArrivalMs?: number;
    settings?: Settings;
    /** Our server's elevator check (DB FaSta); none by default, as without keys. */
    elevatorStatus?: (legs: StationLeg[]) => Promise<StationCheck[] | null>;
    /** The S-Bahn and U-Bahn stations (public/transit-berlin.json); none by default. */
    stations?: Station[];
    transitStations?: () => Promise<Station[]>;
    plan?: (req: PlanRequest, signal?: AbortSignal) => Promise<PlanResponse>;
    /** Each new route asked for; the answer never comes. */
    onPlan?: (req: PlanRequest) => void;
    /** The trains that already asked for a new route on this trip, as saved with it before a reload. */
    rerouted?: string[];
    /** The BVG's check of a train; "running" with nothing more by default. */
    trainStatus?: (leg: Leg) => Promise<TrainCheck>;
    /** The BVG's warnings for the first train, from the check at Start. */
    startNotice?: TrainNotices;
  },
) {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: o.startMs });
  let gps: PositionCallback = () => {};
  const listeners = new Map<string, Set<() => void>>();
  const page = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener(type: string, fn: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) { listeners.get(type)?.delete(fn); },
  };
  const event = (type: string) => { for (const fn of listeners.get(type) ?? []) fn(); };
  // `talking`: a phrase is still being said (speak starts one; set false once it has been said to its end).
  const speech = { stops: 0, primes: 0, talking: false };
  // What the phone says (lib/speech.ts): kept here, with the trip's time.
  const spoken: { atMs: number; text: string }[] = [];
  const globals: Record<string, unknown> = {
    document: page,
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
      plan: (req: PlanRequest, signal?: AbortSignal) => {
        o.onPlan?.(req);
        return o.plan ? o.plan(req, signal) : new Promise(() => {});
      },
      transitStations: () => o.transitStations ? o.transitStations() : Promise.resolve(o.stations ?? []),
      askOtherTrains: () => Promise.resolve(o.trains ?? []),
      trainStatus: (leg: Leg) => {
        trainChecks.push(leg);
        return o.trainStatus ? o.trainStatus(leg) : Promise.resolve({ status: "running" });
      },
      elevatorStatus: (legs: StationLeg[], signal?: AbortSignal) => {
        liftChecks.push({ atMs: Date.now(), legs, signal });
        return o.elevatorStatus ? o.elevatorStatus(legs) : Promise.resolve(null);
      },
    },
    "./ItineraryList": { ModeSign: () => null, trainName: () => "Train" },
    "./PlatformBadge": { PlatformBadge: () => null },
    "./ManeuverGlyph": { ManeuverGlyph: () => null },
    "@/lib/speech": {
      speak(text: string) {
        spoken.push({ atMs: Date.now(), text });
        speech.talking = true;
      },
      primeSpeech() { speech.primes++; },
      stopSpeaking() {
        speech.stops++;
        const cut = speech.talking;
        speech.talking = false;
        return cut;
      },
    },
  });
  const arrived: ({ atMs: number } | undefined)[] = [];
  const trainChecks: Leg[] = [];
  const liftChecks: { atMs: number; legs: StationLeg[]; signal?: AbortSignal }[] = [];
  const outOnMap: ElevatorOut[][] = [];
  let ended = 0;
  const rerouted: Itinerary[] = [];
  // The trains TripPanel says asked for a new route, for the saved trip.
  const trainsRerouted: string[] = [];
  const props = {
    itinerary: o.itinerary,
    startNotice: o.startNotice,
    rerouted: o.rerouted,
    onTrainRerouted(key: string) {
      trainsRerouted.push(key);
    },
    settings: o.settings ?? DEFAULT_SETTINGS,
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
    onReroute(itinerary: Itinerary) {
      rerouted.push(itinerary);
      props.itinerary = itinerary;
    },
    onElevatorsOut(elevators: ElevatorOut[]) {
      outOnMap.push(elevators);
    },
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
    rerouted,
    trainsRerouted,
    settle,
    route(itinerary: Itinerary) { props.itinerary = itinerary; render(); },
    spoken,
    speech,
    event,
    unmount: () => host.unmount(),
    /** The page shown or hidden (another app, the phone locked). */
    visible(shown: boolean) {
      page.visibilityState = shown ? "visible" : "hidden";
      event("visibilitychange");
    },
    /** The trip's settings changed, as in Settings. */
    settings(next: Settings) {
      props.settings = next;
    },
    liftChecks,
    /** Each train the trip asked the BVG about. */
    trainChecks,
    outOnMap,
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
    /** What the hidden live region holds for a screen reader (`status`, or the cancelled train's `alert`). */
    announced(role: "status" | "alert" = "status") {
      const find = (node: any): any => {
        if (!node || typeof node !== "object") return null;
        if (Array.isArray(node)) return node.map(find).find((n: any) => n != null) ?? null;
        if (node.props?.role === role && node.props?.className === "sr-only") return node;
        return find(node.props?.children);
      };
      const text = (node: any): string =>
        node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : Array.isArray(node) ? node.map(text).join("") : text(node.props?.children);
      return text(find(render())?.props.children);
    },
    /** The trip screen as drawn now. */
    tree: () => render(),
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
