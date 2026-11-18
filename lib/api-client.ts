// Browser-side calls to our own API routes (never to Transitous directly).

import {
  compareQuery,
  departuresQuery,
  geocodeQuery,
  planQuery,
  type ApiError,
  type CompareRequest,
  type CompareResponse,
  type DeparturesRequest,
  type DeparturesResponse,
  type GeocodeRequest,
  type GeocodeResponse,
  type ImportListResponse,
  type PlanRequest,
  type PlanResponse,
} from "./contract";
import { mockGeocode, mockPlan } from "./mock";

const USE_MOCK = process.env.NEXT_PUBLIC_MOCK_API === "1";

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly code: ApiError["error"]["code"] | "network",
  ) {
    super(message);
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
