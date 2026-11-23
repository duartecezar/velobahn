// Browser-side calls to our own API routes (never to Transitous directly).

import {
  compareQuery,
  departuresQuery,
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
  type GeocodeRequest,
  type GeocodeResponse,
  type ImportListResponse,
  type LatLon,
  type Leg,
  type OtherTrain,
  type OtherTrainsResponse,
  type PlanRequest,
  type PlanResponse,
} from "./contract";
import { mockGeocode, mockPlan } from "./mock";
import { OTHER_TRAINS_FROM_MS, otherTrainsAsker, wantsOtherTrains } from "./other-trains";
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

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiRequestError("Could not reach the server. Check your connection.", "network");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const apiError = (body as ApiError | null)?.error;
    throw new ApiRequestError(apiError?.message ?? `Request failed (${res.status})`, apiError?.code ?? "internal");
  }
  return body as T;
}

export async function geocode(req: GeocodeRequest, signal?: AbortSignal): Promise<GeocodeResponse> {
  if (USE_MOCK) return mockGeocode(req.q);
  return getJson<GeocodeResponse>(`/api/geocode?${geocodeQuery(req)}`, signal);
}

export async function plan(req: PlanRequest, signal?: AbortSignal): Promise<PlanResponse> {
  if (USE_MOCK) return mockPlan(req);
  return getJson<PlanResponse>(`/api/plan?${planQuery(req)}`, signal);
}

export async function departures(req: DeparturesRequest, signal?: AbortSignal): Promise<DeparturesResponse> {
  if (USE_MOCK) return { departures: [] };
  return getJson<DeparturesResponse>(`/api/departures?${departuresQuery(req)}`, signal);
}

/** How long the station card waits for its departures before saying they are unavailable. */
const STATION_DEPARTURES_WAIT_MS = 8000;

/**
 * Every train leaving the station around `at`, for the station card. Never throws: a failure,
 * a slow answer or the day's limit gives null, and the card says the departures are unavailable.
 */
export async function stationDepartures(at: LatLon, signal?: AbortSignal): Promise<Departure[] | null> {
  if (USE_MOCK) return [];
  if (signal?.aborted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STATION_DEPARTURES_WAIT_MS);
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop);
  try {
    const res = await getJson<DeparturesResponse>(`/api/departures?${departuresQuery({ at, time: new Date().toISOString() })}`, controller.signal);
    return Array.isArray(res?.departures) ? res.departures : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

/** A shared Google Maps list, read by our server (two requests to Google, started by a tap). */
export async function importList(url: string, signal?: AbortSignal): Promise<ImportListResponse> {
  let res: Response;
  try {
    res = await fetch("/api/import-list", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url }),
      signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiRequestError("Could not reach the server. Check your connection.", "network");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const apiError = (body as ApiError | null)?.error;
    throw new ApiRequestError(apiError?.message ?? `Request failed (${res.status})`, apiError?.code ?? "internal");
  }
  return body as ImportListResponse;
}

/** The same trip without a bike, for the history's time saved. */
export async function compareWithoutBike(req: CompareRequest, signal?: AbortSignal): Promise<CompareResponse> {
  if (USE_MOCK) return { minutes: null };
  return getJson<CompareResponse>(`/api/compare?${compareQuery(req)}`, signal);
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRAIN_STATUS_WAIT_MS);
  try {
    const check = await getJson<Partial<TrainCheck>>(`/api/train-status?${params}`, controller.signal);
    const short = (value: unknown) => (typeof value === "string" && value.length > 0 && value.length <= 10 ? value : undefined);
    const platform = short(check?.platform);
    const plannedPlatform = platform ? short(check?.plannedPlatform) : undefined;
    return {
      status: check?.status === "cancelled" || check?.status === "running" ? check.status : "unknown",
      ...(platform ? { platform } : {}),
      ...(plannedPlatform ? { plannedPlatform } : {}),
    };
  } catch {
    return { status: "unknown" };
  } finally {
    clearTimeout(timer);
  }
}

/** How long the app waits for the other trains: the BVG's journey search is slow, and nothing waits on it. */
const OTHER_TRAINS_WAIT_MS = 12_000;

/**
 * Other trains from a train leg's boarding station to its get-off station, by the BVG (through
 * our server), for an opened leg. Never throws: a failure, a slow answer or the day's limit is
 * an empty list, and the leg shows no such section.
 */
export async function otherTrains(leg: Leg): Promise<OtherTrain[]> {
  const product = bvgProduct(leg.transitMode);
  if (USE_MOCK || !product || !wantsOtherTrains(leg)) return [];
  const planned = Date.parse(leg.scheduledStartTime ?? leg.startTime);
  const params = new URLSearchParams({
    from: `${leg.from.lat},${leg.from.lon}`,
    fromName: leg.from.name,
    to: `${leg.to.lat},${leg.to.lon}`,
    toName: leg.to.name,
    time: new Date(Math.max(Date.now(), planned - OTHER_TRAINS_FROM_MS)).toISOString(),
    product,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OTHER_TRAINS_WAIT_MS);
  try {
    const res = await getJson<Partial<OtherTrainsResponse>>(`/api/other-trains?${params}`, controller.signal);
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
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `otherTrains`, asked once per leg in two minutes: an opened leg in the planner and the trip
 * near its station share the answer.
 */
export const askOtherTrains = otherTrainsAsker(otherTrains);

/** How long the app waits for a way round the cobblestones before showing the options without it. */
const BIKE_ROUTE_WAIT_MS = 8000;

/** A bike ride round the cobblestones, by BRouter through our server; null on any trouble. */
export async function bikeRoute(from: LatLon, to: LatLon, signal?: AbortSignal): Promise<BikeRoute | null> {
  if (USE_MOCK || signal?.aborted) return null;
  const params = new URLSearchParams({ from: `${from.lat},${from.lon}`, to: `${to.lat},${to.lon}` });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BIKE_ROUTE_WAIT_MS);
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop);
  try {
    const { route } = await getJson<BikeRouteResponse>(`/api/bike-route?${params}`, controller.signal);
    return route ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}
