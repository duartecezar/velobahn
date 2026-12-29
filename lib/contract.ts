// Shared contract between the frontend and our own API routes.
// The browser only ever talks to /api/geocode and /api/plan; only the server
// talks to Transitous (docs/decisions.md T1). Both sides import from here, so
// change this file first and then both ends.

import type { ImportedList } from "./google-list";
import type { Profile, VsFastest } from "./profiles";
import type { TrainType } from "./settings";

export interface LatLon {
  lat: number;
  lon: number;
}

/** Error body returned by every API route with a non-2xx status. */
export interface ApiError {
  error: {
    code: "bad_request" | "rate_limited" | "upstream_error" | "upstream_timeout" | "not_found" | "internal" | "unauthorized" | "conflict" | "too_large" | "unavailable";
    message: string;
  };
}

// ---------------------------------------------------------------------------
// GET /api/geocode?q=<text>[&near=<lat>,<lon>]
// ---------------------------------------------------------------------------

export interface GeocodeRequest {
  /** What the user typed. The server ignores queries shorter than 3 characters. */
  q: string;
  /** Bias results towards this point (e.g. the map centre). */
  near?: LatLon;
}

export type PlaceKind = "address" | "stop" | "place";

export interface Place extends LatLon {
  id: string;
  kind: PlaceKind;
  /** Short name, e.g. "Alexanderplatz" or "Invalidenstraße 1". */
  name: string;
  /** Extra context for the suggestion list, e.g. "10115 Berlin, Mitte". */
  detail?: string;
  /** Its street address, "Invalidenstraße 1, 10115 Berlin", when it has a street (lib/address.ts). */
  address?: string;
}

export interface GeocodeResponse {
  places: Place[];
}

// ---------------------------------------------------------------------------
// GET /api/reverse-geocode?at=<lat>,<lon>
// ---------------------------------------------------------------------------

/** The street address nearest a point, for the CSV export; null when none is known. */
export interface ReverseGeocodeResponse {
  address: string | null;
}

// ---------------------------------------------------------------------------
// GET /api/plan?from=<lat>,<lon>&to=<lat>,<lon>[&time=<ISO>][&arriveBy=true][&bikeOnly=true][&profiles=true]
// ---------------------------------------------------------------------------

export interface PlanRequest {
  from: LatLon;
  to: LatLon;
  /** ISO 8601 date-time. Omitted means "leave now". */
  time?: string;
  /** If true, `time` is the latest arrival time instead of the departure time. */
  arriveBy?: boolean;
  /** If true, only the ride all the way by bike, without trains. */
  bikeOnly?: boolean;
  /** If true, also the Least cycling search (a second call to Transitous; lib/profiles.ts). Not with bikeOnly. */
  profiles?: boolean;
  /** The rider's average speed, 8–25 km/h (lib/settings.ts). Omitted means 13.3. */
  speedKmh?: number;
  /** Train types to leave out; never all of them. */
  avoid?: TrainType[];
}

/** How the rider moves on a leg. WALK means pushing the bike (transfers). */
export type LegMode = "BIKE" | "WALK" | "TRANSIT";

/** MOTIS transit mode names, passed through as-is (e.g. "SUBURBAN", "REGIONAL_RAIL", "BUS"). */
export type TransitMode = string;

export interface LegPlace extends LatLon {
  name: string;
  /** Present for stops/stations. */
  stopId?: string;
  /** The platform, with live data when the feed has it, e.g. "2". Only where the timetable gives one. */
  track?: string;
  /** The timetable's platform, when it differs from `track`: the train was moved. */
  scheduledTrack?: string;
}

/** One turn-by-turn instruction on a BIKE or WALK leg. */
export interface Step {
  /** MOTIS relative direction: "DEPART", "LEFT", "RIGHT", "SLIGHTLY_LEFT", "CONTINUE", "STAIRS", "ELEVATOR", … */
  direction: string;
  /** Empty for unnamed paths. */
  streetName: string;
  /** Distance covered by this instruction, in metres. */
  distanceM: number;
  /** Where the manoeuvre happens, as [lon, lat]. */
  at: [number, number];
  /** The router doesn't name streets (BRouter): the instruction says only which way to turn. */
  unnamed?: true;
  /** At a roundabout, the exit to take (1 = the first), when the router says. */
  exit?: number;
}

/** A stop a train or bus passes between boarding and getting off. */
export interface TransitStop extends LatLon {
  name: string;
  /** ISO 8601, with live data when the feed has it. */
  arrival?: string;
  departure?: string;
}

export interface Leg {
  mode: LegMode;
  /** Only for TRANSIT legs. */
  transitMode?: TransitMode;
  /** Line name shown to the user, e.g. "S7", "RE1". Only for TRANSIT legs. */
  lineName?: string;
  /** Direction, e.g. "Potsdam Hbf". Only for TRANSIT legs. */
  headsign?: string;
  /** The feed's direction of the line (GTFS direction_id), to find other trains going the same way. */
  directionId?: string;
  /** Line colour as "#rrggbb" when the feed provides one. */
  color?: string;
  agencyName?: string;
  from: LegPlace;
  to: LegPlace;
  /** ISO 8601 date-times. */
  startTime: string;
  endTime: string;
  durationSec: number;
  distanceM?: number;
  /** Decoded path as [lon, lat] pairs (GeoJSON order), ready for MapLibre. */
  geometry: [number, number][];
  /** True if times include real-time data. */
  realTime: boolean;
  /** Stops passed on the way, without the boarding and alighting stops. Only for TRANSIT legs, when the feed has them. */
  stops?: TransitStop[];
  /** The timetable's departure, when it differs from startTime (live data). Only for TRANSIT legs. */
  scheduledStartTime?: string;
  /** The train doesn't run, or doesn't stop where the rider gets on or off. Only for TRANSIT legs. */
  cancelled?: boolean;
  /** Short notices from the operator about this leg. Only for TRANSIT legs. */
  alerts?: string[];
  /** Metres on cobbled streets, by OpenStreetMap. Only for BIKE legs, when there are any. */
  cobblestonesM?: number;
  /** Metres on rough ways (lib/rough-ways.ts), by OpenStreetMap. Only for BIKE legs, when there are any. */
  roughM?: number;
  /** Turn-by-turn instructions. Only for BIKE and WALK legs. */
  steps?: Step[];
  /** Total climb and descent in metres, from OpenStreetMap elevation data. Only for BIKE and WALK legs. */
  elevationUpM?: number;
  elevationDownM?: number;
  /**
   * The street elevator of the station where this bike leg meets a train: to the boarding platform
   * when the leg ends there, from the platform got off at when it starts there (OpenStreetMap,
   * lib/elevators.ts). Only for BIKE legs before or after a train, not between two.
   */
  elevator?: Elevator;
  /** Added by the app: the leg's line was moved to the elevator (lib/elevator-legs.ts). */
  viaElevator?: true;
  /**
   * A train: the part of it to board so as to get off by the elevator the route takes (lib/boarding.ts,
   * v0.5.4); absent when that isn't clear.
   */
  boardAt?: BoardAt;
}

/** The part of a train: the front is the end it travels towards. */
export type BoardAt = "front" | "middle" | "back";

/** A street elevator at a station, by OpenStreetMap. */
export interface Elevator extends LatLon {
  /** The platform it reaches: the train's track, or the tracks along the platform ("3/5"). */
  platform?: string;
  /** The street it opens onto. */
  street?: string;
  /** Out of service now, by DB FaSta (v0.5.2): every elevator to its platform is; else the leg goes to one that works. */
  outOfService?: true;
  /** What DB says about it when out of service ("Wartungsarbeiten", …). */
  status?: string;
  /**
   * Not on the platform in OpenStreetMap (v0.6.2, BUG-080): shown, but the bike leg isn't moved to
   * it, as the push from it to the train would be a straight line across the station.
   */
  offPlatform?: true;
}

/** A station elevator DB FaSta reports out of service now (lib/elevator-status.ts). */
export interface ElevatorOut extends LatLon {
  /** What DB says about it, when anything. */
  status?: string;
}

export interface Itinerary {
  startTime: string;
  endTime: string;
  durationSec: number;
  transfers: number;
  legs: Leg[];
  /** Added by the app: another option with one bike leg on a way round the cobblestones, or round rough ways (lib/fewer-cobbles.ts). */
  fewerCobbles?: {
    /** How much longer the whole trip takes than the option it comes from. */
    extraSec: number;
    /** Round rough ways, not cobblestones. */
    rough?: true;
  };
  /** Added by the app: the profiles this option is, e.g. Fastest (lib/profiles.ts). */
  profiles?: Profile[];
  /** Added by the app: how this option differs from Fastest; on every card but Fastest's. */
  vsFastest?: VsFastest;
  /** Added by the app: shown under "Other options", past the cards sorted by cycling (lib/profiles.ts). */
  later?: true;
  /** Added by the app: from the search without the bike condition (PlanResponse.bikesUnknown), so bikes may not be allowed. */
  bikesUnknown?: true;
  /** The farthest VBB fare zone its trains reach, for the bike ticket (lib/fare-zones.ts); absent without trains or when unknown. */
  fareZone?: "AB" | "C" | "beyond";
  /**
   * How a bike gets to each S-Bahn, U-Bahn and regional platform where the rider boards, gets off or
   * changes trains (lib/elevators.ts, stationChecks); absent without such trains. Trams, buses and
   * ferries are at street level.
   */
  stations?: StationCheck[];
}

/** How a bike gets to a train platform, from OpenStreetMap (docs/decisions.md P6, v0.5.0). */
export type PlatformAccess = "elevator" | "step-free" | "stairs" | "unknown";

/** One station of a route where an elevator may be needed. */
export interface StationCheck extends LatLon {
  kind: "board" | "alight" | "transfer";
  /** The stop's name, as the route gives it. */
  station: string;
  /** The platform (track) that decides, when known. */
  platform?: string;
  access: PlatformAccess;
  /**
   * Every elevator to that platform is out of service now (DB FaSta, v0.5.2): `access` is then
   * "stairs", and these are the elevators, for the map. Absent when one works, or nothing is known.
   */
  outOfService?: ElevatorOut[];
}

/** One leg of a route as a trip's elevator check sends it (POST /api/elevator-status): enough to find its platforms. */
export interface StationLeg {
  mode: LegMode;
  transitMode?: TransitMode;
  from: LegPlace;
  to: LegPlace;
}

export interface ElevatorStatusRequest {
  /** What is left of the route, from the train the rider waits for or is on. */
  legs: StationLeg[];
}

export interface ElevatorStatusResponse {
  /** Whether DB FaSta answered: false means nothing is known now, and nothing should change. */
  live: boolean;
  /** The legs' stations as a route search gives them (Itinerary.stations), with FaSta's states. */
  stations: StationCheck[];
}

export interface PlanResponse {
  /** Sorted by arrival time (earliest first). May be empty. */
  itineraries: Itinerary[];
  /** With `profiles`: the options with short rides to and from the trains. Absent when that search failed. */
  leastCycling?: Itinerary[];
  /**
   * With `profiles`, when neither search found a train: the train options of one more search
   * that doesn't require the trains to carry bikes. Absent when there was none, or it failed.
   */
  bikesUnknown?: Itinerary[];
}

// ---------------------------------------------------------------------------
// GET /api/departures?stopId=<id>&time=<ISO>[&line=<name>][&mode=<MOTIS mode>]
// GET /api/departures?at=<lat>,<lon>&time=<ISO>  (a station on the map, all its trains)
// ---------------------------------------------------------------------------

export interface DeparturesRequest {
  /** The boarding stop, as in LegPlace.stopId: one platform, so one direction. */
  stopId?: string;
  /** Or a station tapped on the map: every train leaving from around this point (lib/departures.ts). */
  at?: LatLon;
  /** From when, ISO 8601. */
  time: string;
  /** Only this line, e.g. "S8". */
  line?: string;
  /** Only this direction of the line, as in Leg.directionId: a station's platforms may serve both. */
  directionId?: string;
  /** Only this MOTIS transit mode, e.g. "SUBURBAN", to keep the answer small. */
  mode?: TransitMode;
}

export interface Departure {
  line: string;
  /** MOTIS transit mode, e.g. "SUBURBAN", for the S or U sign. */
  mode?: TransitMode;
  /** Line colour as "#rrggbb" when the feed provides one. */
  color?: string;
  headsign: string;
  /** ISO 8601, with live data when the feed has it. */
  time: string;
  scheduledTime: string;
  realTime: boolean;
  /** The train, or its stop here, is cancelled. */
  cancelled: boolean;
  track?: string;
  /** The timetable's platform, when it differs from `track`. */
  scheduledTrack?: string;
  bikesAllowed?: boolean;
}

export interface DeparturesResponse {
  departures: Departure[];
}

// ---------------------------------------------------------------------------
// GET /api/other-trains?from=<lat>,<lon>&fromName=…&to=<lat>,<lon>&toName=…&time=<ISO>&product=…
// Other trains to the same get-off station, by the BVG (lib/other-trains.ts).
// ---------------------------------------------------------------------------

export interface OtherTrain {
  line: string;
  /** MOTIS transit mode, e.g. "SUBURBAN", for the S or U sign and the line colour. */
  mode: TransitMode;
  headsign?: string;
  /** Departure, ISO 8601, with live data when the BVG has it. */
  time: string;
  scheduledTime: string;
  /** Arrival at the get-off station, ISO 8601, when known. */
  arrival?: string;
  track?: string;
  /** The timetable's platform, when it differs from `track`. */
  scheduledTrack?: string;
  cancelled: boolean;
}

export interface OtherTrainsResponse {
  /** Empty when there are none, or the BVG can't answer: the section is then left out. */
  trains: OtherTrain[];
}

// ---------------------------------------------------------------------------
// Query-string helpers, so both ends encode requests the same way.
// ---------------------------------------------------------------------------

export function formatLatLon(p: LatLon): string {
  return `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
}

export function parseLatLon(value: string | null): LatLon | null {
  if (!value) return null;
  const parts = value.split(",");
  if (parts.length !== 2 || parts.some((part) => !part.trim())) return null;
  const [lat, lon] = parts.map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

export function geocodeQuery(req: GeocodeRequest): string {
  const params = new URLSearchParams({ q: req.q });
  if (req.near) params.set("near", formatLatLon(req.near));
  return params.toString();
}

export function planQuery(req: PlanRequest): string {
  const params = new URLSearchParams({ from: formatLatLon(req.from), to: formatLatLon(req.to) });
  if (req.time) params.set("time", req.time);
  if (req.arriveBy) params.set("arriveBy", "true");
  if (req.bikeOnly) params.set("bikeOnly", "true");
  if (req.profiles) params.set("profiles", "true");
  if (req.speedKmh !== undefined) params.set("speed", String(req.speedKmh));
  if (req.avoid?.length) params.set("avoid", [...req.avoid].sort().join(","));
  return params.toString();
}

// ---------------------------------------------------------------------------
// GET /api/bike-route?from=<lat>,<lon>&to=<lat>,<lon>
// A bike route round the cobblestones, by BRouter (lib/server/brouter.ts).
// ---------------------------------------------------------------------------

export interface BikeRoute {
  /** [lon, lat] pairs, from start to end. */
  geometry: [number, number][];
  lengthM: number;
  /** Metres on cobbled streets, by the surface BRouter reads from OpenStreetMap. */
  cobblestonesM: number;
  /** Metres on rough ways (lib/rough-ways.ts), by the tags BRouter reads from OpenStreetMap. */
  roughM?: number;
  steps: Step[];
}

export interface BikeRouteResponse {
  /** Null when BRouter can't answer: the app then carries on without it. */
  route: BikeRoute | null;
}

export function departuresQuery(req: DeparturesRequest): string {
  const params = new URLSearchParams({ time: req.time });
  if (req.stopId) params.set("stopId", req.stopId);
  if (req.at) params.set("at", formatLatLon(req.at));
  if (req.line) params.set("line", req.line);
  if (req.directionId) params.set("directionId", req.directionId);
  if (req.mode) params.set("mode", req.mode);
  return params.toString();
}

// ---------------------------------------------------------------------------
// POST /api/import-list  { "url": "<a shared Google Maps list link>" }
// ---------------------------------------------------------------------------

export interface ImportListResponse {
  list: ImportedList;
}

// ---------------------------------------------------------------------------
// GET /api/compare?from=<lat>,<lon>&to=<lat>,<lon>&time=<ISO>
// The same trip without a bike, for the history's "time saved" (one call per trip).
// ---------------------------------------------------------------------------

export interface CompareRequest {
  from: LatLon;
  to: LatLon;
  /** When the trip started, ISO 8601. */
  time: string;
}

export interface CompareResponse {
  /** Minutes by public transport and on foot, or null if no such route was found. */
  minutes: number | null;
}

export function compareQuery(req: CompareRequest): string {
  return new URLSearchParams({ from: `${req.from.lat},${req.from.lon}`, to: `${req.to.lat},${req.to.lon}`, time: req.time }).toString();
}

// ---------------------------------------------------------------------------
// GET /api/sync, PUT /api/sync, DELETE /api/sync/account (v0.6): the locked copy for sync, behind the
// sign-in's token (Authorization: Bearer). The server never sees inside it.

/** The locked copy as our server keeps it; `version` counts the puts, from 1. */
export interface SyncBlob {
  version: number;
  /** The 12-byte IV, in base64. */
  iv: string;
  /** The locked bytes, in base64. */
  ciphertext: string;
  updatedAt: string;
}

export interface SyncGetResponse {
  blob: SyncBlob | null;
}

/** `ifVersion`: the version this copy was merged from; 0 when there was none. */
export interface SyncPutRequest {
  ifVersion: number;
  iv: string;
  ciphertext: string;
}

export interface SyncPutResponse {
  version: number;
}
