// Replays a recorded search through the app's own pipeline: Transitous' raw answers (recorded
// between public places, tests/regressions/fixtures, by scripts/record-search.mjs) go through our server's plan() and the
// planner's rankInMode, exactly as a search in the app does. Nothing else is asked: elevator
// status (FaSta) and BRouter fail, as when they are down.
import "../server-loader.mjs";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { Itinerary, Leg, PlanRequest, PlanResponse } from "../../lib/contract";
import type { ElevatorMode } from "../../lib/settings";

const { plan } = await import("../../lib/server/transitous");
const { rankInMode } = await import("../../lib/elevator-mode");
const { RAIL_MODES } = await import("../../lib/server/transitous");

export type CallKind = "main" | "least" | "rail" | "unflagged" | "brouter";

export interface Fixture {
  about: string;
  request: PlanRequest;
  /** Transitous' answer to each call, as it came; brouter.de's way round, when recorded. */
  answers: Partial<Record<CallKind, unknown>>;
}

/** A recorded search, gzipped: Transitous' answers carry every street step, a megabyte a search. */
export function fixture(name: string): Fixture {
  return JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/${name}.json.gz`, import.meta.url))).toString("utf8")) as Fixture;
}

/** Which of our calls a /plan URL is. */
export function kindOf(url: string): CallKind {
  const p = new URL(url).searchParams;
  if (p.get("transitModes") === RAIL_MODES) return "rail";
  if (p.get("requireBikeTransport") === "false") return "unflagged";
  return p.get("maxPreTransitTime") === "300" ? "least" : "main";
}

/** The answer and the cards as the planner lists them, in elevator mode `mode` (the app's default: any). */
export async function replay(name: string, mode: ElevatorMode = "any"): Promise<{ res: PlanResponse; cards: Itinerary[] }> {
  const fx = fixture(name);
  const real = globalThis.fetch;
  const info = console.info;
  console.info = () => {};
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.includes("transitous.org")) throw new Error(`not recorded: ${url}`);
    const answer = fx.answers[kindOf(url)];
    if (answer === undefined) return new Response("not recorded", { status: 503 });
    return Response.json(answer);
  }) as typeof fetch;
  try {
    const res = await plan(fx.request);
    return { res, cards: rankInMode(res, fx.request.arriveBy === true, mode) };
  } finally {
    globalThis.fetch = real;
    console.info = info;
  }
}

/** "S9 S Treptower Park>S Schöneweide": a train leg, for messages. */
export const legName = (l: Leg) => `${l.lineName ?? l.mode} ${l.from.name}>${l.to.name}`;
/** "S9 + 60": the trains of a card, for messages. */
export const cardName = (it: Itinerary) =>
  it.legs.filter((l) => l.mode === "TRANSIT").map((l) => l.lineName).join(" + ") || "Bike only";

/** The tram and bus legs of 3 stops or fewer on a card; one whose stops aren't listed counts as one stop (BUG-062). */
export const shortStreetLegs = (it: Itinerary) =>
  it.legs.filter((l) => l.mode === "TRANSIT" && (l.transitMode === "TRAM" || l.transitMode === "BUS") && (l.stops?.length ?? 0) + 1 <= 3);
