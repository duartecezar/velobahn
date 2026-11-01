// Browser-side calls to our own API routes (never to Transitous directly).

import {
  geocodeQuery,
  planQuery,
  type ApiError,
  type GeocodeRequest,
  type GeocodeResponse,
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
