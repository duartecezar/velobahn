import "server-only";

import type {
  CompareRequest,
  CompareResponse,
  DeparturesRequest,
  DeparturesResponse,
  GeocodeResponse,
  Itinerary,
  LatLon,
  Leg,
  LegPlace,
  Place,
  PlaceKind,
  PlanRequest,
  PlanResponse,
  ReverseGeocodeResponse,
  TransitStop,
} from "@/lib/contract";
import { cleanTrack } from "@/lib/platform";
import { STATION_DEPARTURES, STATION_MODES, STATION_RADIUS_M, stationBoard, toDepartures } from "@/lib/departures";
import { formatAddress } from "@/lib/address";
import { distanceM, withoutBacktracks, withoutStopJogs, type LonLat } from "@/lib/geo";
import { USER_AGENT } from "@/lib/server/app";
import { dailyCounter, type CallKind } from "@/lib/server/transitous-limits";
import { legCobblesM } from "@/lib/server/cobblestones";
import { legRoughM } from "@/lib/server/rough-ways";
import { decodePolyline } from "@/lib/server/polyline";
import { sameRoute, wantsBikesUnknown, withBikesUnknown } from "@/lib/profiles";
import { mapSteps } from "@/lib/server/steps";
import { routeWithElevators } from "@/lib/server/elevators";
import { elevatorStates } from "@/lib/server/fasta";
import { routeWithFareZone } from "@/lib/server/fare-zones";
import { withLaterStops } from "@/lib/later-stop";
import { avoidedModes, DEFAULT_SPEED_KMH, speedMps } from "@/lib/settings";

const TRANSITOUS_BASE_URL = "https://api.transitous.org";
const TIMEOUT_MS = 30_000;
const MAX_CACHE_ENTRIES = 500;
const PLAN_TTL_MS = 5 * 60 * 1_000;
const GEOCODE_TTL_MS = 24 * 60 * 60 * 1_000;
const DEPARTURES_TTL_MS = 60 * 1_000;
/** "Bike only" rides up to three hours, about 40 km at 13.3 km/h. */
const BIKE_ONLY_MAX_SEC = 3 * 3600;
/**
 * The ride all the way, a Most cycling option when it arrives at most 10 minutes after the
 * fastest (lib/profiles.ts): up to two hours, in the same call. Transitous allows six.
 */
const DIRECT_MAX_SEC = 2 * 3600;
/** Least cycling: rides of at most 5 minutes (about 1.1 km) to and from the trains. */
const LEAST_PRE_POST_SEC = 300;
/** How far ahead to look for the next trains of one line from one platform. */
const DEPARTURES_WINDOW_S = 3600;
const BERLIN_CENTRE: LatLon = { lat: 52.52, lon: 13.405 };
// Rough bounding box of Berlin + Brandenburg (the VBB area, docs/decisions.md P8).
const VBB_MIN = "51.35,11.26";
const VBB_MAX = "53.56,14.77";
// The default bias (1) still ranked a "Hauptstraße" 60 km away first; 5 puts nearby matches first.
const PLACE_BIAS = "5";

export type TransitousErrorCode = "rate_limited" | "upstream_error" | "upstream_timeout";

export class TransitousError extends Error {
  constructor(
    public readonly code: TransitousErrorCode,
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "TransitousError";
  }
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<unknown>>();

const countToday = dailyCounter();

function getCached<T>(key: string): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return undefined;
  }
  // Refresh insertion order so frequently used entries survive the size cap.
  cache.delete(key);
  cache.set(key, entry);
  return entry.value as T;
}

function setCached<T>(key: string, value: T, ttlMs: number): void {
  cache.delete(key);
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  while (cache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    cache.delete(oldestKey);
  }
}

function countCall(kind: CallKind): number {
  const count = countToday(kind);
  if (count === null) throw new TransitousError("rate_limited", "Daily upstream request limit reached", 429);
  return count;
}

async function fetchJson(path: string, kind: CallKind): Promise<unknown> {
  const callNumber = countCall(kind);
  console.info(`[transitous] ${kind} call #${callNumber} today (cache miss)`);

  let response: Response;
  try {
    response = await fetch(`${TRANSITOUS_BASE_URL}${path}`, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new TransitousError("upstream_timeout", "Transitous did not respond in time", 504);
    }
    throw new TransitousError("upstream_error", "Could not reach Transitous", 502);
  }

  if (!response.ok) {
    throw new TransitousError("upstream_error", `Transitous returned HTTP ${response.status}`, 502);
  }

  try {
    return await response.json();
  } catch {
    throw new TransitousError("upstream_error", "Transitous returned an invalid response", 502);
  }
}

interface MotisArea {
  name?: unknown;
  adminLevel?: unknown;
  default?: unknown;
}

interface MotisMatch {
  type?: unknown;
  name?: unknown;
  id?: unknown;
  lat?: unknown;
  lon?: unknown;
  street?: unknown;
  houseNumber?: unknown;
  zip?: unknown;
  areas?: unknown;
}

function placeKind(type: string): PlaceKind {
  if (type === "ADDRESS") return "address";
  if (type === "STOP") return "stop";
  return "place";
}

function mapMatch(match: MotisMatch): Place | null {
  if (
    typeof match.type !== "string" ||
    typeof match.id !== "string" ||
    typeof match.name !== "string" ||
    typeof match.lat !== "number" ||
    typeof match.lon !== "number"
  ) {
    return null;
  }

  const kind = placeKind(match.type);
  const addressName = [match.street, match.houseNumber]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join(" ");
  // e.g. "Mitte, 10178 Berlin": the most local area, then zip + the area MOTIS marks as default (the city).
  const areas = (Array.isArray(match.areas) ? (match.areas as MotisArea[]) : []).filter(
    (area): area is { name: string; adminLevel: number; default?: unknown } =>
      typeof area.name === "string" && area.name.length > 0 && typeof area.adminLevel === "number",
  );
  const city = areas.find((area) => area.default === true);
  const local = areas
    .filter((area) => area.adminLevel > (city?.adminLevel ?? 2) && area.name !== city?.name)
    .sort((a, b) => b.adminLevel - a.adminLevel)[0];
  const zip = typeof match.zip === "string" ? match.zip : undefined;
  const cityPart = [zip, city?.name].filter(Boolean).join(" ");
  const detail = [local?.name, cityPart].filter(Boolean).join(", ");
  const address = formatAddress({
    street: typeof match.street === "string" ? match.street : undefined,
    houseNumber: typeof match.houseNumber === "string" ? match.houseNumber : undefined,
    zip,
    city: city?.name,
  });

  return {
    // Address matches come back with an empty id.
    id: match.id || `${kind}:${match.lat.toFixed(6)},${match.lon.toFixed(6)}`,
    kind,
    name: kind === "address" && addressName ? addressName : match.name,
    ...(detail ? { detail } : {}),
    ...(address ? { address } : {}),
    lat: match.lat,
    lon: match.lon,
  };
}

function rounded(value: number, decimals: number): string {
  return value.toFixed(decimals);
}

export async function geocode(text: string, near?: LatLon): Promise<GeocodeResponse> {
  const normalizedText = text.trim().toLowerCase();
  if (normalizedText.length < 3) return { places: [] };

  const bias = near ?? BERLIN_CENTRE;
  const key = `geocode:${normalizedText}:${rounded(bias.lat, 2)},${rounded(bias.lon, 2)}`;
  const cached = getCached<GeocodeResponse>(key);
  if (cached) return cached;

  const params = new URLSearchParams({
    text: text.trim(),
    place: `${bias.lat},${bias.lon}`,
    placeBias: PLACE_BIAS,
    min: VBB_MIN,
    max: VBB_MAX,
    type: "ADDRESS,STOP,PLACE",
    numResults: "8",
    language: "en",
  });
  const raw = await fetchJson(`/api/v1/geocode?${params}`, "geocode");
  if (!Array.isArray(raw)) {
    throw new TransitousError("upstream_error", "Transitous returned an invalid geocode response", 502);
  }
  const response: GeocodeResponse = {
    // MOTIS returns one match per building entrance, so the same address can appear several times.
    places: raw
      .map((match) => mapMatch(match as MotisMatch))
      .filter((place): place is Place => place !== null)
      .filter((place, i, all) => all.findIndex((p) => p.name === place.name && p.detail === place.detail) === i),
  };
  setCached(key, response, GEOCODE_TTL_MS);
  return response;
}

/**
 * The street address nearest a point, for the CSV export: one reverse geocode, counted with address
 * search (its 1000 a day), and kept for a day per point to about 10 m.
 */
export async function reverseGeocode(at: LatLon): Promise<ReverseGeocodeResponse> {
  const key = `reverse:${rounded(at.lat, 4)},${rounded(at.lon, 4)}`;
  const cached = getCached<ReverseGeocodeResponse>(key);
  if (cached) return cached;
  const params = new URLSearchParams({ place: `${at.lat},${at.lon}`, type: "ADDRESS" });
  const raw = await fetchJson(`/api/v1/reverse-geocode?${params}`, "geocode");
  if (!Array.isArray(raw)) {
    throw new TransitousError("upstream_error", "Transitous returned an invalid reverse geocode response", 502);
  }
  const nearest = raw
    .map((match) => mapMatch(match as MotisMatch))
    .filter((place): place is Place => place?.address !== undefined)
    .sort((a, b) => distanceM([a.lon, a.lat], [at.lon, at.lat]) - distanceM([b.lon, b.lat], [at.lon, at.lat]))[0];
  const response: ReverseGeocodeResponse = { address: nearest?.address ?? null };
  setCached(key, response, GEOCODE_TTL_MS);
  return response;
}

interface MotisPlace {
  name?: unknown;
  track?: unknown;
  scheduledTrack?: unknown;
  lat?: unknown;
  lon?: unknown;
  stopId?: unknown;
  arrival?: unknown;
  departure?: unknown;
  cancelled?: unknown;
}

interface MotisAlert {
  headerText?: unknown;
  descriptionText?: unknown;
}

interface MotisGeometry {
  points?: unknown;
  precision?: unknown;
}

interface MotisLeg {
  mode?: unknown;
  from?: unknown;
  to?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  duration?: unknown;
  distance?: unknown;
  legGeometry?: unknown;
  routeShortName?: unknown;
  displayName?: unknown;
  headsign?: unknown;
  directionId?: unknown;
  routeColor?: unknown;
  agencyName?: unknown;
  realTime?: unknown;
  steps?: unknown;
  intermediateStops?: unknown;
  scheduledStartTime?: unknown;
  cancelled?: unknown;
  tripCancelled?: unknown;
  alerts?: unknown;
}

/** At most this many notices per leg, each cut to this length: the card shows them under the stops. */
const MAX_ALERTS = 3;
const ALERT_MAX_CHARS = 280;

/** The operator's notices on a leg (works, replacement buses, a stop not served), shortest form first. */
function mapAlerts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const texts = (value as MotisAlert[]).flatMap((a) => {
    const text = [a?.headerText, a?.descriptionText].find((t): t is string => typeof t === "string" && t.trim() !== "");
    if (!text) return [];
    const clean = text.replace(/\s+/g, " ").trim();
    return [clean.length > ALERT_MAX_CHARS ? `${clean.slice(0, ALERT_MAX_CHARS - 1)}…` : clean];
  });
  return [...new Set(texts)].slice(0, MAX_ALERTS);
}


interface MotisItinerary {
  startTime?: unknown;
  endTime?: unknown;
  duration?: unknown;
  transfers?: unknown;
  legs?: unknown;
}

interface MotisPlan {
  itineraries?: unknown;
  direct?: unknown;
}

function mapLegPlace(value: unknown): LegPlace {
  const place = value as MotisPlace;
  if (typeof place?.name !== "string" || typeof place.lat !== "number" || typeof place.lon !== "number") {
    throw new Error("Invalid MOTIS leg place");
  }
  const track = cleanTrack(place.track);
  const scheduled = cleanTrack(place.scheduledTrack);
  return {
    name: place.name,
    lat: place.lat,
    lon: place.lon,
    ...(typeof place.stopId === "string" ? { stopId: place.stopId } : {}),
    ...(track ? { track } : {}),
    ...(track && scheduled && scheduled !== track ? { scheduledTrack: scheduled } : {}),
  };
}

/**
 * The stops between boarding and getting off; a stop without a name or position is left out.
 * An empty list stays empty: a ride of one stop, which the short-hop rule must see (BUG-062).
 * Undefined only when the feed doesn't list them.
 */
function mapStops(value: unknown): TransitStop[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return (value as MotisPlace[]).flatMap((stop) => {
    if (typeof stop?.name !== "string" || typeof stop.lat !== "number" || typeof stop.lon !== "number") return [];
    return [
      {
        name: stop.name,
        lat: stop.lat,
        lon: stop.lon,
        ...(typeof stop.arrival === "string" ? { arrival: stop.arrival } : {}),
        ...(typeof stop.departure === "string" ? { departure: stop.departure } : {}),
      },
    ];
  });
}

function mapLeg(value: unknown): Leg {
  const leg = value as MotisLeg;
  if (
    typeof leg.mode !== "string" ||
    typeof leg.startTime !== "string" ||
    typeof leg.endTime !== "string" ||
    typeof leg.duration !== "number" ||
    typeof leg.realTime !== "boolean"
  ) {
    throw new Error("Invalid MOTIS leg");
  }
  const geometry = leg.legGeometry as MotisGeometry;
  if (typeof geometry?.points !== "string" || typeof geometry.precision !== "number") {
    throw new Error("Invalid MOTIS leg geometry");
  }

  const mode = leg.mode === "BIKE" ? "BIKE" : leg.mode === "WALK" ? "WALK" : "TRANSIT";
  const stops = mode === "TRANSIT" ? mapStops(leg.intermediateStops) : undefined;
  // Cancelled: the whole trip, or the stop where the rider gets on or off.
  const cancelled =
    mode === "TRANSIT" &&
    (leg.cancelled === true ||
      leg.tripCancelled === true ||
      (leg.from as MotisPlace | undefined)?.cancelled === true ||
      (leg.to as MotisPlace | undefined)?.cancelled === true);
  const alerts = mode === "TRANSIT" ? mapAlerts(leg.alerts) : [];
  const cobbles = mode === "BIKE" ? legCobblesM(leg.steps) : 0;
  const rough = mode === "BIKE" ? legRoughM(leg.steps) : 0;
  const decoded = decodePolyline(geometry.points, geometry.precision);
  // Train shapes can run back over their own tracks, and step out to each stop's point; bike routes are kept as they are.
  const passed = (stops ?? []).map((s): LonLat => [s.lon, s.lat]);
  const ends = [leg.from, leg.to]
    .map((p) => p as MotisPlace | undefined)
    .flatMap((p): LonLat[] => (typeof p?.lon === "number" && typeof p.lat === "number" ? [[p.lon, p.lat]] : []));
  const legGeometry = mode === "TRANSIT" ? withoutStopJogs(withoutBacktracks(decoded, passed), [...ends, ...passed]) : decoded;
  const street = mode === "TRANSIT" ? undefined : mapSteps(leg.steps, legGeometry);
  const lineName =
    typeof leg.routeShortName === "string" && leg.routeShortName
      ? leg.routeShortName
      : typeof leg.displayName === "string" && leg.displayName
        ? leg.displayName
        : undefined;

  return {
    mode,
    ...(mode === "TRANSIT" ? { transitMode: leg.mode } : {}),
    ...(mode === "TRANSIT" && lineName ? { lineName } : {}),
    ...(mode === "TRANSIT" && typeof leg.headsign === "string" ? { headsign: leg.headsign } : {}),
    ...(mode === "TRANSIT" && typeof leg.directionId === "string" ? { directionId: leg.directionId } : {}),
    ...(mode === "TRANSIT" && typeof leg.routeColor === "string" && leg.routeColor
      ? { color: `#${leg.routeColor.replace(/^#/, "")}` }
      : {}),
    ...(mode === "TRANSIT" && typeof leg.agencyName === "string" ? { agencyName: leg.agencyName } : {}),
    from: mapLegPlace(leg.from),
    to: mapLegPlace(leg.to),
    startTime: leg.startTime,
    ...(mode === "TRANSIT" && typeof leg.scheduledStartTime === "string" ? { scheduledStartTime: leg.scheduledStartTime } : {}),
    endTime: leg.endTime,
    durationSec: leg.duration,
    ...(typeof leg.distance === "number" ? { distanceM: leg.distance } : {}),
    geometry: legGeometry,
    realTime: leg.realTime,
    ...(stops ? { stops } : {}),
    ...(cancelled ? { cancelled: true } : {}),
    ...(cobbles > 0 ? { cobblestonesM: cobbles } : {}),
    ...(rough > 0 ? { roughM: rough } : {}),
    ...(alerts.length > 0 ? { alerts } : {}),
    ...(street
      ? { steps: street.steps, elevationUpM: street.elevationUpM, elevationDownM: street.elevationDownM }
      : {}),
  };
}

function mapItinerary(value: unknown): Itinerary {
  const itinerary = value as MotisItinerary;
  if (
    typeof itinerary.startTime !== "string" ||
    typeof itinerary.endTime !== "string" ||
    typeof itinerary.duration !== "number" ||
    typeof itinerary.transfers !== "number" ||
    !Array.isArray(itinerary.legs)
  ) {
    throw new Error("Invalid MOTIS itinerary");
  }
  return {
    startTime: itinerary.startTime,
    endTime: itinerary.endTime,
    durationSec: itinerary.duration,
    transfers: itinerary.transfers,
    legs: itinerary.legs.map(mapLeg),
  };
}

function minuteIso(date = new Date()): string {
  date.setUTCSeconds(0, 0);
  return date.toISOString();
}

/** The search without the bike condition: rail, tram and ferry, never buses. */
const UNFLAGGED_MODES = "SUBURBAN,SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,TRAM,FERRY";
/** The trains the rail search keeps: S-Bahn and regional, which take bikes best (docs/decisions.md §7). */
export const RAIL_MODES = "SUBURBAN,REGIONAL_RAIL,REGIONAL_FAST_RAIL";
/** Every search's modes; buses only where the timetable says they carry bikes (night buses). */
const PLAN_MODES = "SUBURBAN,SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,TRAM,BUS,FERRY";

/** The modes without the train types the rider leaves out (lib/settings.ts). */
function withoutAvoided(modes: string, avoid: PlanRequest["avoid"]): string {
  const left = avoidedModes(avoid ?? []);
  return modes
    .split(",")
    .filter((m) => !left.has(m))
    .join(",");
}

/** One /plan call, cached for 5 minutes by its exact question. */
async function planCall(params: URLSearchParams, kind: "plan" | "least" | "rail" | "unflagged"): Promise<Itinerary[]> {
  const key = `plan:${params}`;
  const cached = getCached<Itinerary[]>(key);
  if (cached) return cached;
  const raw = (await fetchJson(`/api/v6/plan?${params}`, kind)) as MotisPlan;
  const transit = Array.isArray(raw?.itineraries) ? raw.itineraries : [];
  const direct = Array.isArray(raw?.direct) ? raw.direct : [];
  try {
    // The farthest fare zone its trains reach (lib/fare-zones.ts). The elevators come after the
    // cache (plan): whether one works changes within these 5 minutes.
    const itineraries = [...transit, ...direct]
      .map(mapItinerary)
      .map(routeWithFareZone)
      .sort((a, b) => Date.parse(a.endTime) - Date.parse(b.endTime));
    setCached(key, itineraries, PLAN_TTL_MS);
    return itineraries;
  } catch {
    throw new TransitousError("upstream_error", "Transitous returned an invalid plan response", 502);
  }
}

/**
 * The options from A to B, each bike leg meeting a train with its station's street elevator and the
 * route with how a bike gets to each platform (lib/elevators.ts), by OpenStreetMap and, when DB
 * FaSta answers, whether the elevators work now (lib/server/fasta.ts). FaSta is asked alongside
 * Transitous, never for a ride without trains; without its answer, OpenStreetMap alone.
 */
export async function plan(request: PlanRequest): Promise<PlanResponse> {
  const states = request.bikeOnly ? Promise.resolve(null) : elevatorStates().catch(() => null);
  const response = await search(request);
  const now = await states;
  const withLifts = (list: Itinerary[]) => list.map((it) => routeWithElevators(it, now));
  return {
    ...response,
    itineraries: withLifts(response.itineraries),
    ...(response.leastCycling ? { leastCycling: withLifts(response.leastCycling) } : {}),
    ...(response.bikesUnknown ? { bikesUnknown: withLifts(response.bikesUnknown) } : {}),
  };
}

/**
 * The options with their last train staying on to a later stop, in place or added after (lib/later-stop.ts),
 * from both answers; a new or changed option has its fare zone found again.
 */
function stayingOn(options: Itinerary[], pool: Itinerary[], deadlineMs: number): Itinerary[] {
  return withLaterStops(options, pool, deadlineMs).map((it) => {
    if (options.includes(it)) return it;
    const { fareZone: _old, ...rest } = it;
    return routeWithFareZone(rest);
  });
}

/**
 * The options from A to B. With `profiles`, a second call in parallel for Least cycling, with
 * short rides to and from the trains: one search doesn't always find it (docs/decisions.md P3).
 * That call failing, or over its own daily limit, only leaves Least cycling out.
 */
async function search(request: PlanRequest): Promise<PlanResponse> {
  const params = new URLSearchParams({
    fromPlace: `${rounded(request.from.lat, 6)},${rounded(request.from.lon, 6)}`,
    toPlace: `${rounded(request.to.lat, 6)},${rounded(request.to.lon, 6)}`,
    requireBikeTransport: "true",
    preTransitModes: "BIKE",
    postTransitModes: "BIKE",
    directModes: "BIKE",
    // The rider's speed (lib/settings.ts); 13.3 km/h by default, the average of a normal bike in
    // Berlin, stops included (Bikemap, 2021). Part of the cache key, as every parameter is.
    cyclingSpeed: speedMps(request.speedKmh ?? DEFAULT_SPEED_KMH.normal).toFixed(2),
    maxPreTransitTime: "1800",
    maxPostTransitTime: "1800",
    maxDirectTime: String(DIRECT_MAX_SEC),
    time: request.time ?? minuteIso(),
    arriveBy: request.arriveBy === true ? "true" : "false",
    transitModes: withoutAvoided(PLAN_MODES, request.avoid),
  });
  if (request.bikeOnly) {
    // No transit at all: an empty list asks Transitous for the direct ride only, and up to
    // three hours of it, as far as its own server limit allows.
    params.set("transitModes", "");
    params.set("maxDirectTime", String(BIKE_ONLY_MAX_SEC));
    return { itineraries: await planCall(params, "plan") };
  }
  const deadlineMs = request.arriveBy ? Date.parse(params.get("time")!) : Infinity;
  if (!request.profiles) {
    const found = await planCall(params, "plan");
    return { itineraries: stayingOn(found, found, deadlineMs) };
  }

  const least = new URLSearchParams(params);
  least.set("maxPreTransitTime", String(LEAST_PRE_POST_SEC));
  least.set("maxPostTransitTime", String(LEAST_PRE_POST_SEC));
  // No ride all the way: the main call has it, and here it would only cut slower train options.
  least.set("maxDirectTime", "0");
  // S-Bahn and regional trains only (BUG-077): the main search keeps the earliest arrivals, so a ride
  // to an S-Bahn station further away loses to a U-Bahn or tram arriving sooner and never comes back.
  const rail = new URLSearchParams(params);
  rail.set("transitModes", withoutAvoided(RAIL_MODES, request.avoid));
  rail.set("maxDirectTime", "0");
  const [main, foundLeast, foundRail] = await Promise.all([
    planCall(params, "plan"),
    planCall(least, "least").catch(() => null),
    rail.get("transitModes") ? planCall(rail, "rail").catch(() => []) : Promise.resolve([]),
  ]);
  // Of its routes the main search doesn't have, the earliest of each joins the main search's options.
  const railOnly = foundRail.filter((it, i) => !main.some((m) => sameRoute(m, it)) && foundRail.findIndex((o) => sameRoute(o, it)) === i);
  const found = [...main, ...railOnly].sort(
    (a, b) => Date.parse(a.endTime) - Date.parse(b.endTime),
  );
  const pool = [...found, ...(foundLeast ?? [])];
  const itineraries = stayingOn(found, pool, deadlineMs);
  const leastCycling = foundLeast && stayingOn(foundLeast, pool, deadlineMs);
  const response: PlanResponse = { itineraries, ...(leastCycling ? { leastCycling } : {}) };
  if (!wantsBikesUnknown(itineraries, leastCycling)) return response;
  // Only the ride all the way came back: once more without the bike condition, for trains the
  // timetable doesn't say carry bikes (some tram lines, though the BVG takes bikes on trams).
  // No buses: they don't take bikes. Over its own limit, or failing, it adds nothing.
  const unflagged = new URLSearchParams(params);
  unflagged.set("requireBikeTransport", "false");
  unflagged.set("transitModes", withoutAvoided(UNFLAGGED_MODES, request.avoid));
  unflagged.set("maxDirectTime", "0");
  return withBikesUnknown(response, () => planCall(unflagged, "unflagged"));
}

/**
 * Minutes the same trip takes without a bike, by public transport and on foot, leaving at
 * `time`: the earliest arrival Transitous finds, or null if it finds none. For the history's
 * "time saved"; one call per trip, with its own daily limit.
 */
export async function withoutBike(request: CompareRequest): Promise<CompareResponse> {
  const time = minuteIso(new Date(request.time));
  const key = `compare:${rounded(request.from.lat, 6)}:${rounded(request.from.lon, 6)}:${rounded(request.to.lat, 6)}:${rounded(request.to.lon, 6)}:${time}`;
  const cached = getCached<CompareResponse>(key);
  if (cached) return cached;

  const params = new URLSearchParams({
    fromPlace: `${request.from.lat},${request.from.lon}`,
    toPlace: `${request.to.lat},${request.to.lon}`,
    preTransitModes: "WALK",
    postTransitModes: "WALK",
    directModes: "WALK",
    time,
    arriveBy: "false",
    transitModes: "SUBURBAN,SUBWAY,REGIONAL_RAIL,REGIONAL_FAST_RAIL,TRAM,BUS,FERRY",
  });
  const raw = (await fetchJson(`/api/v6/plan?${params}`, "compare")) as MotisPlan;
  const all = [...(Array.isArray(raw?.itineraries) ? raw.itineraries : []), ...(Array.isArray(raw?.direct) ? raw.direct : [])];
  const arrivals = all
    .map((it) => Date.parse((it as { endTime?: unknown }).endTime as string))
    .filter((ms) => Number.isFinite(ms));
  const response: CompareResponse = {
    minutes: arrivals.length > 0 ? Math.max(0, Math.round((Math.min(...arrivals) - Date.parse(time)) / 60_000)) : null,
  };
  setCached(key, response, PLAN_TTL_MS);
  return response;
}

/**
 * The next departures: of one line from one platform (a train leg opened), or of every train
 * at a station tapped on the map (`at`). Both share the cache and the daily limit.
 */
export async function departures(request: DeparturesRequest): Promise<DeparturesResponse> {
  if (request.at) return stationDepartures(request.at, request.time);
  const key = `departures:${request.stopId}:${request.time}:${request.line ?? ""}:${request.directionId ?? ""}:${request.mode ?? ""}`;
  const cached = getCached<DeparturesResponse>(key);
  if (cached) return cached;

  const params = new URLSearchParams({
    stopId: request.stopId ?? "",
    time: request.time,
    n: "10",
    window: String(DEPARTURES_WINDOW_S),
    ...(request.mode ? { mode: request.mode } : {}),
  });
  const raw = await fetchJson(`/api/v6/stoptimes?${params}`, "departures");
  const response: DeparturesResponse = { departures: toDepartures(raw, request.line, request.directionId) };
  setCached(key, response, DEPARTURES_TTL_MS);
  return response;
}

/**
 * Every train leaving a station on the map, by its point: the station has no stop id in our
 * network file, so Transitous takes the platforms within 200 m of it.
 */
async function stationDepartures(at: LatLon, time: string): Promise<DeparturesResponse> {
  const center = `${rounded(at.lat, 5)},${rounded(at.lon, 5)}`;
  const key = `station:${center}:${time}`;
  const cached = getCached<DeparturesResponse>(key);
  if (cached) return cached;

  const params = new URLSearchParams({
    center,
    radius: String(STATION_RADIUS_M),
    exactRadius: "true",
    time,
    n: String(STATION_DEPARTURES),
    mode: STATION_MODES,
  });
  const raw = await fetchJson(`/api/v6/stoptimes?${params}`, "departures");
  const response: DeparturesResponse = { departures: stationBoard(raw) };
  setCached(key, response, DEPARTURES_TTL_MS);
  return response;
}
