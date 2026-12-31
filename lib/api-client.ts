// Browser-side calls to our own API routes (never to Transitous directly).

import {
  compareQuery,
  departuresQuery,
  formatLatLon,
  geocodeQuery,
  planQuery,
  type ApiError,
  type BikeRoute,
  type BikeRouteResponse,
  type CompareRequest,
  type CompareResponse,
  type Departure,
  type DeparturesRequest,
  type DeparturesResponse,
  type ElevatorStatusResponse,
  type GeocodeRequest,
  type GeocodeResponse,
  type ImportListResponse,
  type LatLon,
  type Leg,
  type OtherTrain,
  type OtherTrainsResponse,
  type PlanRequest,
  type PlanResponse,
  type ReverseGeocodeResponse,
  type StationCheck,
  type StationLeg,
} from "./contract";
import { mockGeocode, mockPlan } from "./mock";
import { stationsOf, type Station } from "./stayed-on";
import { OTHER_TRAINS_FROM_MS, otherTrainsAsker, wantsOtherTrains } from "./other-trains";
import type { ReportBody } from "./report";
import { readNotices } from "./train-notices";
import { bvgProduct, type TrainCheck } from "./train-status";

const USE_MOCK = process.env.NEXT_PUBLIC_MOCK_API === "1";

// Without a parameter property, so the tests can load this file with Node's type stripping.
export class ApiRequestError extends Error {
  readonly code: ApiError["error"]["code"] | "network";

  constructor(message: string, code: ApiError["error"]["code"] | "network") {
    super(message);
    this.code = code;
  }
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiRequestError("Could not reach the server. Check your connection.", "network");
  }
  const body = await res.json().catch((err: unknown) => {
    if ((err as Error).name === "AbortError") throw err;
    return null;
  });
  if (!res.ok) {
    const apiError = (body as ApiError | null)?.error;
    throw new ApiRequestError(apiError?.message ?? `Request failed (${res.status})`, apiError?.code ?? "internal");
  }
  return body as T;
}

/** A request with its own deadline, also cancelled when its view closes. */
async function timedJson<T>(url: string, waitMs: number, signal?: AbortSignal, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), waitMs);
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop);
  if (signal?.aborted) controller.abort();
  try {
    return await requestJson<T>(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

export async function geocode(req: GeocodeRequest, signal?: AbortSignal): Promise<GeocodeResponse> {
  if (USE_MOCK) return mockGeocode(req.q);
  return requestJson<GeocodeResponse>(`/api/geocode?${geocodeQuery(req)}`, { signal });
}

/** How long the export waits for one street address before using the trip's name. */
const REVERSE_GEOCODE_WAIT_MS = 8_000;

/** The street address nearest a point, for the CSV export (lib/trip-addresses.ts); null when none is known. Rejects on failure. */
export async function reverseGeocode(at: LatLon): Promise<string | null> {
  if (USE_MOCK) return null;
  const res = await timedJson<Partial<ReverseGeocodeResponse>>(`/api/reverse-geocode?at=${formatLatLon(at)}`, REVERSE_GEOCODE_WAIT_MS);
  return typeof res?.address === "string" && res.address.length > 0 && res.address.length <= 200 ? res.address : null;
}

let stations: Promise<Station[]> | null = null;

/** The S-Bahn and U-Bahn stations the map draws (public/transit-berlin.json), loaded once; none on trouble. */
export function transitStations(): Promise<Station[]> {
  stations ??= fetch("/transit-berlin.json")
    .then((res) => (res.ok ? res.json() : null))
    .then(stationsOf)
    .catch(() => {
      stations = null;
      return [];
    });
  return stations;
}

export async function plan(req: PlanRequest, signal?: AbortSignal): Promise<PlanResponse> {
  if (USE_MOCK) return mockPlan(req);
  return requestJson<PlanResponse>(`/api/plan?${planQuery(req)}`, { signal });
}

export async function departures(req: DeparturesRequest, signal?: AbortSignal): Promise<DeparturesResponse> {
  if (USE_MOCK) return { departures: [] };
  return requestJson<DeparturesResponse>(`/api/departures?${departuresQuery(req)}`, { signal });
}

/** How long sending a report may take before it says it couldn't. */
const REPORT_WAIT_MS = 10_000;

/** How long the station card waits for its departures before saying they are unavailable. */
const STATION_DEPARTURES_WAIT_MS = 8000;

/**
 * Every train leaving the station around `at`, for the station card. Never throws: a failure,
 * a slow answer or the day's limit gives null, and the card says the departures are unavailable.
 */
export async function stationDepartures(at: LatLon, signal?: AbortSignal): Promise<Departure[] | null> {
  if (USE_MOCK) return [];
  if (signal?.aborted) return null;
  try {
    const res = await timedJson<DeparturesResponse>(
      `/api/departures?${departuresQuery({ at, time: new Date().toISOString() })}`,
      STATION_DEPARTURES_WAIT_MS,
      signal,
    );
    return Array.isArray(res?.departures) ? res.departures : null;
  } catch {
    return null;
  }
}

/** A shared Google Maps list, read by our server (two requests to Google, started by a tap). */
export async function importList(url: string, signal?: AbortSignal): Promise<ImportListResponse> {
  return requestJson<ImportListResponse>("/api/import-list", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
    signal,
  });
}

/** The same trip without a bike, for the history's time saved. */
export async function compareWithoutBike(req: CompareRequest, signal?: AbortSignal): Promise<CompareResponse> {
  if (USE_MOCK) return { minutes: null };
  return requestJson<CompareResponse>(`/api/compare?${compareQuery(req)}`, { signal });
}

/** How long the app waits for the BVG check before carrying on without it. */
const TRAIN_STATUS_WAIT_MS = 4000;

/**
 * Whether a train runs, and from which platform, by the BVG's departure board (through our
 * server). Never throws: a failure, a slow answer or no match is "unknown", and the app
 * carries on as before.
 */
export async function trainStatus(leg: Leg, purpose: "check" | "platform" = "check"): Promise<TrainCheck> {
  const product = bvgProduct(leg.transitMode);
  if (USE_MOCK || !product || !leg.lineName) return { status: "unknown" };
  const params = new URLSearchParams({
    at: `${leg.from.lat},${leg.from.lon}`,
    station: leg.from.name,
    line: leg.lineName,
    time: leg.scheduledStartTime ?? leg.startTime,
    product,
    ...(leg.headsign ? { headsign: leg.headsign } : {}),
    // A platform for an opened route card, counted apart from the cancellation checks.
    ...(purpose === "platform" ? { for: "platform" } : {}),
  });
  try {
    const check = await timedJson<Partial<TrainCheck>>(`/api/train-status?${params}`, TRAIN_STATUS_WAIT_MS);
    const short = (value: unknown) => (typeof value === "string" && value.length > 0 && value.length <= 10 ? value : undefined);
    const platform = short(check?.platform);
    const plannedPlatform = platform ? short(check?.plannedPlatform) : undefined;
    const notices = readNotices(check?.notices);
    return {
      status: check?.status === "cancelled" || check?.status === "running" ? check.status : "unknown",
      ...(platform ? { platform } : {}),
      ...(plannedPlatform ? { plannedPlatform } : {}),
      ...(notices.length > 0 ? { notices } : {}),
      ...(check?.replacementBus === true ? { replacementBus: true as const } : {}),
    };
  } catch {
    return { status: "unknown" };
  }
}

/** How long the app waits for the other trains: the BVG's journey search is slow, and nothing waits on it. */
const OTHER_TRAINS_WAIT_MS = 12_000;

/**
 * Other trains from a train leg's boarding station to its get-off station, by the BVG (through
 * our server), for an opened leg. Never throws: a failure, a slow answer or the day's limit is
 * an empty list, and the leg shows no such section. `fromMs`: the trip's question, from its own
 * time (lib/other-trains.ts, OTHER_TRAINS_FROM_MS).
 */
export async function otherTrains(leg: Leg, fromMs?: number): Promise<OtherTrain[]> {
  const product = bvgProduct(leg.transitMode);
  if (USE_MOCK || !product || !wantsOtherTrains(leg)) return [];
  const planned = Date.parse(leg.scheduledStartTime ?? leg.startTime);
  const params = new URLSearchParams({
    from: `${leg.from.lat},${leg.from.lon}`,
    fromName: leg.from.name,
    to: `${leg.to.lat},${leg.to.lon}`,
    toName: leg.to.name,
    time: new Date(fromMs ?? Math.max(Date.now(), planned - OTHER_TRAINS_FROM_MS)).toISOString(),
    product,
  });
  try {
    const res = await timedJson<Partial<OtherTrainsResponse>>(`/api/other-trains?${params}`, OTHER_TRAINS_WAIT_MS);
    if (!Array.isArray(res?.trains)) return [];
    const text = (value: unknown, max: number) => typeof value === "string" && value.length > 0 && value.length <= max;
    const date = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));
    return res.trains.filter(
      (t): t is OtherTrain =>
        !!t &&
        text(t.line, 20) &&
        text(t.mode, 40) &&
        date(t.time) &&
        date(t.scheduledTime) &&
        typeof t.cancelled === "boolean" &&
        (t.arrival === undefined || date(t.arrival)) &&
        (t.track === undefined || text(t.track, 10)) &&
        (t.scheduledTrack === undefined || text(t.scheduledTrack, 10)),
    );
  } catch {
    return [];
  }
}

/** `otherTrains`, asked once per leg in two minutes, and again after an empty answer. */
export const askOtherTrains = otherTrainsAsker(otherTrains);

/**
 * How long the app waits for a way round the cobblestones; the options are already shown, it comes
 * after them. Our server waits 12 s for each of brouter.de's answers (a profile upload, a route) and
 * once more when it is overloaded (BUG-075).
 */
const BIKE_ROUTE_WAIT_MS = 30_000;

/** A bike ride round the cobblestones, by BRouter through our server; null on any trouble. */
export async function bikeRoute(from: LatLon, to: LatLon, signal?: AbortSignal): Promise<BikeRoute | null> {
  if (USE_MOCK || signal?.aborted) return null;
  const params = new URLSearchParams({ from: `${from.lat},${from.lon}`, to: `${to.lat},${to.lon}` });
  try {
    const { route } = await timedJson<BikeRouteResponse>(`/api/bike-route?${params}`, BIKE_ROUTE_WAIT_MS, signal);
    return route ?? null;
  } catch {
    return null;
  }
}

/** How long Start or an opened card waits for the piece to a station's elevator; the leg stays as it was without it. */
const ELEVATOR_ROUTE_WAIT_MS = 6000;

/** The short ride between a bike leg and its station's elevator, by BRouter through our server; null on any trouble. */
export async function elevatorRoute(from: LatLon, to: LatLon, signal?: AbortSignal): Promise<BikeRoute | null> {
  if (USE_MOCK || signal?.aborted) return null;
  const params = new URLSearchParams({ from: `${from.lat},${from.lon}`, to: `${to.lat},${to.lon}` });
  try {
    const { route } = await timedJson<BikeRouteResponse>(`/api/elevator-route?${params}`, ELEVATOR_ROUTE_WAIT_MS, signal);
    return route ?? null;
  } catch {
    return null;
  }
}

/** How long a trip's elevator check waits; nothing waits on it, and the next comes in 5 minutes. */
const ELEVATOR_STATUS_WAIT_MS = 8000;

/**
 * The stations of what is left of a route, with whether their elevators work now (DB FaSta, through
 * our server). Never throws: null when FaSta isn't there (no keys, its daily limit, any trouble), a
 * slow answer or a failure, and the trip changes nothing.
 */
export async function elevatorStatus(legs: StationLeg[], signal?: AbortSignal): Promise<StationCheck[] | null> {
  if (USE_MOCK || legs.length === 0) return null;
  try {
    const res = await timedJson<Partial<ElevatorStatusResponse>>("/api/elevator-status", ELEVATOR_STATUS_WAIT_MS, signal, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ legs }),
    });
    if (res?.live !== true || !Array.isArray(res.stations)) return null;
    const point = (p: unknown) => !!p && Number.isFinite((p as StationCheck).lat) && Number.isFinite((p as StationCheck).lon);
    return res.stations.filter(
      (s): s is StationCheck =>
        point(s) &&
        typeof s.station === "string" &&
        (s.kind === "board" || s.kind === "alight" || s.kind === "transfer") &&
        typeof s.access === "string" &&
        (s.outOfService === undefined || (Array.isArray(s.outOfService) && s.outOfService.every(point))),
    );
  } catch {
    return null;
  }
}

/** Why a report wasn't sent: the day's reports are used up, or it couldn't reach us. */
export type ReportError = "limited" | "failed";

/** "Report a problem" (v0.8.0, lib/report.ts): null once kept, else why not. */
export async function sendReport(body: ReportBody): Promise<ReportError | null> {
  if (USE_MOCK) return null;
  try {
    const res = await timedJson<{ ok?: boolean }>("/api/report", REPORT_WAIT_MS, undefined, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res?.ok === true ? null : "failed";
  } catch (caught) {
    return caught instanceof ApiRequestError && caught.code === "rate_limited" ? "limited" : "failed";
  }
}
