"use client";

import * as maplibregl from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import type { ElevatorOut, Itinerary, LatLon, Place, StationCheck } from "@/lib/contract";
import { ALT_ROUTE_COLOR, BIKE_CASING_COLOR, BIKE_COLOR, formatDuration, legColor, legLabel, shortStationName } from "@/lib/format";
import { cumulativeDistances, projectOnLine, type LonLat } from "@/lib/geo";
import { lineStyle } from "@/lib/line-colors";
import { addSavedPlacesLayer, SAVED_PLACES_LAYER, setSavedPlaces, type MapSavedPlace } from "./saved-places-layer";
import { addStationCards, type StationTap } from "./station-card";
import { addTransitNetwork, setBaseMapRailVisible, setTransitNetworkVisible, STATION_LAYERS } from "./transit-network";

// OpenFreeMap: free, no key, no cookies (docs/decisions.md T2). Its TileJSON
// supplies the OpenFreeMap / OpenMapTiles / OpenStreetMap attribution.
export const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const ROAD_SHIELDS = ["highway-shield-non-us", "highway-shield-us-interstate", "road_shield_us"];
export const BERLIN: [number, number] = [13.405, 52.52];

// Copied into public/ by scripts/copy-maplibre-worker.mjs on npm install.
maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

const ROUTE_SOURCE = "route";
const ALT_SOURCE = "route-alternatives";
const STOPS_SOURCE = "route-stops";
/** The stops of the rider's train: dots from this zoom, names from STOP_NAMES_MIN_ZOOM, as in Google Maps. */
const STOPS_MIN_ZOOM = 12;
const STOP_NAMES_MIN_ZOOM = 14;
/** Camera while following the rider: close, map turned to the direction of travel; tilted in 3D. */
const FOLLOW_ZOOM = 17;
/** After a trip, the planner opens around the rider at street level. */
const AFTER_TRIP_ZOOM = 15;
const PITCH_3D = 45;
/** The base map's extruded buildings, shown only in 3D. */
const BUILDINGS_3D = "building-3d";
/** Station elevators show close in only (owner, 2026-11-30: one covered the S sign at S Karlshorst). */
const ELEVATOR_MIN_ZOOM = 16;
/** An S or U sign drawn within this many pixels of an elevator's chip hides the chip: the sign always wins. */
const ELEVATOR_CLEAR_PX = 16;
/** Where the map draws station signs: ours, and the base map's own rail stations when ours are off. */
const SIGN_LAYERS = [...STATION_LAYERS, "poi_transit"];
/** A small lift: a car between up and down arrows. */
const ELEVATOR_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="7.5" y="2.5" width="6" height="11" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
  '<path d="M2 6.5 4 4.25 6 6.5M2 9.5l2 2.25 2-2.25" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
/** Stairs: three steps. */
const STAIRS_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 13.5h4v-3.5h4V6.5h4V3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Per-browser map settings. Flat (2D) with the S/U network shown unless changed.
const VIEW_3D_KEY = "bike.map.3d";
const NETWORK_KEY = "bike.map.network";

function loadFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}

function storeFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // Private mode or blocked storage: the setting lasts until the page closes.
  }
}

/** Route lines are thinner when zoomed out (as in Google Maps) and full width at street level. */
function width(px: number | maplibregl.ExpressionSpecification): maplibregl.ExpressionSpecification {
  const scaled = (k: number) => (typeof px === "number" ? px * k : ["*", k, px]);
  return ["interpolate", ["linear"], ["zoom"], 10, scaled(0.45), 14, scaled(0.75), 16, px] as maplibregl.ExpressionSpecification;
}

/** The train or bus to take is wider than the bike legs and the S/U network under it. */
const TRANSIT_PX = 9;
/** During a trip it is the only line on the map, and wider still. */
const TRANSIT_TRIP_PX = 12;

function casingWidth(transitPx: number) {
  return width(["match", ["get", "mode"], "TRANSIT", transitPx + 3, 9] as maplibregl.ExpressionSpecification);
}

/** 3D and S/U buttons, under the zoom buttons. */
class TogglesControl implements maplibregl.IControl {
  private container = document.createElement("div");
  readonly view3d = document.createElement("button");
  readonly network = document.createElement("button");

  constructor(onView3d: () => void, onNetwork: () => void) {
    this.container.className = "maplibregl-ctrl maplibregl-ctrl-group map-toggles";
    for (const [button, text, title, onClick] of [
      [this.view3d, "3D", "3D view", onView3d],
      [this.network, "S U", "S-Bahn and U-Bahn lines", onNetwork],
    ] as const) {
      button.type = "button";
      button.textContent = text;
      button.title = title;
      button.setAttribute("aria-label", title);
      button.addEventListener("click", onClick);
      this.container.append(button);
    }
  }

  onAdd() {
    return this.container;
  }

  onRemove() {
    this.container.remove();
  }
}

/** Where the rider is drawn and which way they face (degrees from north), if known. */
export interface RiderFix {
  position: LonLat;
  heading: number | null;
}

const ARROW_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 14 14 8 10.8 2 14Z" fill="#ffffff"/></svg>';

/** Shortest turn from a to b in degrees, -180..180. */
function turnDelta(a: number, b: number): number {
  return ((b - a + 540) % 360) - 180;
}

/** Another route option, drawn faded behind the selected one. */
export interface Alternative {
  index: number;
  itinerary: Itinerary;
}

interface Props {
  itinerary: Itinerary | null;
  alternatives?: Alternative[];
  /** The user tapped a faded route option on the map. */
  onSelect?: (index: number) => void;
  from: Place | null;
  to: Place | null;
  savedPlaces?: MapSavedPlace[];
  onCenterChange?: (center: LatLon) => void;
  /** The rider's GPS position during a trip. */
  rider?: RiderFix | null;
  /** A trip is in progress: the camera belongs to the rider, not the whole route. */
  trip?: boolean;
  /** Keep the camera on the rider. */
  follow?: boolean;
  /** The user dragged the map, so it should stop following. */
  onUserPan?: () => void;
  /** The user tapped a saved place on the map. */
  onSavedPlace?: (id: string) => void;
  /** "Route here" on a station's card; without it, the card has no such button. */
  onRouteToStation?: (station: Place) => void;
  /** A station tapped on the map (null: a tap elsewhere): its sheet with the next departures. Not during a trip. */
  onOpenStation?: (station: StationTap | null) => void;
  /** Where the user is, outside a trip: a small blue dot. */
  me?: LonLat | null;
  /** A leg of the route to show on its own; a new count shows it again. */
  focusLeg?: { legIndex: number; count: number } | null;
  /** Stations of the route with stairs only, in the elevator mode (lib/elevator-mode.ts): a stairs chip each. */
  stairs?: StationCheck[];
  /** Elevators out of service now at the route's stations (DB FaSta, lib/elevator-mode.ts): a crossed-out chip each. */
  elevatorsOut?: ElevatorOut[];
}

function routeGeoJson(itinerary: Itinerary | null): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: (itinerary?.legs ?? []).map((leg) => ({
      type: "Feature",
      properties: {
        mode: leg.mode,
        color: legColor(leg),
        fg: leg.mode === "TRANSIT" ? lineStyle(leg).fg : "#ffffff",
        label: leg.mode === "TRANSIT" ? legLabel(leg) : "",
      },
      geometry: { type: "LineString", coordinates: leg.geometry },
    })),
  };
}

/** Every stop of each train leg, boarding and getting off included, placed on the drawn line. */
function stopsGeoJson(itinerary: Itinerary | null): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const leg of itinerary?.legs ?? []) {
    if (leg.mode !== "TRANSIT" || leg.geometry.length < 2) continue;
    const cumulative = cumulativeDistances(leg.geometry);
    for (const stop of [leg.from, ...(leg.stops ?? []), leg.to]) {
      // A station's point is the middle of its platforms, often a few metres beside the tracks.
      const { point } = projectOnLine(leg.geometry, cumulative, [stop.lon, stop.lat]);
      features.push({
        type: "Feature",
        properties: { name: shortStationName(stop.name) },
        geometry: { type: "Point", coordinates: point },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

function alternativesGeoJson(alternatives: Alternative[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: alternatives.map(({ index, itinerary }) => ({
      type: "Feature",
      properties: { index, label: formatDuration(itinerary.durationSec) },
      geometry: { type: "MultiLineString", coordinates: itinerary.legs.map((leg) => leg.geometry) },
    })),
  };
}

export function RouteMap({
  itinerary,
  alternatives = [],
  onSelect,
  from,
  to,
  savedPlaces,
  onCenterChange,
  rider,
  trip = false,
  follow = false,
  onUserPan,
  onSavedPlace,
  onRouteToStation,
  onOpenStation,
  me,
  focusLeg,
  stairs = [],
  elevatorsOut = [],
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const elevatorMarkersRef = useRef<maplibregl.Marker[]>([]);
  const stairsMarkersRef = useRef<maplibregl.Marker[]>([]);
  const outMarkersRef = useRef<maplibregl.Marker[]>([]);
  // The route the camera last fitted: one moved to its station elevators is the same route.
  const fittedRef = useRef("");
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const meMarkerRef = useRef<maplibregl.Marker | null>(null);
  // The rider glides from the last drawn position to each new GPS fix instead of jumping.
  const shownRef = useRef<{ position: LonLat; heading: number | null } | null>(null);
  // The rider's last position in this trip; unlike shownRef it outlives the end of the trip.
  const lastRiderRef = useRef<LonLat | null>(null);
  const frameRef = useRef(0);
  const followRef = useRef(follow);
  followRef.current = follow;
  const [view3d, setView3d] = useState(false);
  const [network, setNetwork] = useState(true);
  // A trip shows only the rider's own line, unless asked; that choice lasts for the trip and isn't stored.
  const [networkOnTrip, setNetworkOnTrip] = useState(false);
  const showNetwork = trip ? networkOnTrip : network;
  const view3dRef = useRef(view3d);
  view3dRef.current = view3d;
  const showNetworkRef = useRef(showNetwork);
  showNetworkRef.current = showNetwork;
  const togglesRef = useRef<TogglesControl | null>(null);
  const pitch = () => (view3dRef.current ? PITCH_3D : 0);
  const props = {
    itinerary,
    alternatives,
    savedPlaces,
    onSelect,
    onCenterChange,
    onUserPan,
    onSavedPlace,
    onRouteToStation,
    onOpenStation,
    trip,
  };
  const latest = useRef(props);
  latest.current = props;

  /** What the network and railways look like now; while riding, the rider's line stands out. */
  function applyLines(map: maplibregl.Map) {
    setTransitNetworkVisible(map, showNetworkRef.current);
    setBaseMapRailVisible(map, !latest.current.trip || showNetworkRef.current);
    const transitPx = latest.current.trip ? TRANSIT_TRIP_PX : TRANSIT_PX;
    map.setPaintProperty("route-transit", "line-width", width(transitPx));
    map.setPaintProperty("route-casing", "line-width", casingWidth(transitPx));
  }

  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE_URL,
      center: BERLIN,
      zoom: 10,
      attributionControl: false,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: false }));
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const toggles = new TogglesControl(
      () => setView3d((v) => !v),
      () => (latest.current.trip ? setNetworkOnTrip : setNetwork)((v) => !v),
    );
    togglesRef.current = toggles;
    map.addControl(toggles, "top-right");

    map.on("load", () => {
      // Other options first, so the selected route is drawn on top (as in Apple Maps / Google Maps).
      map.addSource(ALT_SOURCE, { type: "geojson", data: alternativesGeoJson(latest.current.alternatives) });
      map.addLayer({
        id: "route-alt",
        type: "line",
        source: ALT_SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ALT_ROUTE_COLOR, "line-width": width(6), "line-opacity": 0.9 },
      });
      map.addLayer({
        id: "route-alt-label",
        type: "symbol",
        source: ALT_SOURCE,
        layout: {
          "symbol-placement": "line-center",
          "text-field": ["get", "label"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 12,
        },
        paint: { "text-color": "#3c4043", "text-halo-color": "#ffffff", "text-halo-width": 2 },
      });
      map.on("click", "route-alt", (e) => {
        const index = e.features?.[0]?.properties?.index;
        if (typeof index === "number") latest.current.onSelect?.(index);
      });
      map.on("mouseenter", "route-alt", () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", "route-alt", () => (map.getCanvas().style.cursor = ""));

      map.addSource(ROUTE_SOURCE, { type: "geojson", data: routeGeoJson(latest.current.itinerary) });
      // Casing under each line: dark around bike legs, white around transit lines.
      map.addLayer({
        id: "route-casing",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["!=", ["get", "mode"], "WALK"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["match", ["get", "mode"], "TRANSIT", "#ffffff", BIKE_CASING_COLOR],
          "line-width": casingWidth(TRANSIT_PX),
        },
      });
      map.addLayer({
        id: "route-transit",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "TRANSIT"],
        layout: { "line-join": "round", "line-cap": "round" },
        // Solid, in the line's own colour, as in Google Maps.
        paint: { "line-color": ["get", "color"], "line-width": width(TRANSIT_PX) },
      });
      map.addLayer({
        id: "route-bike",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "BIKE"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": BIKE_COLOR, "line-width": width(6) },
      });
      // Pushing the bike: dots in the bike colour, like walking in Google Maps.
      map.addLayer({
        id: "route-walk",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "WALK"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": BIKE_COLOR, "line-width": width(5), "line-dasharray": [0.1, 1.8] },
      });
      // The rider's own stops, only during a trip (see the effect that fills STOPS_SOURCE).
      map.addSource(STOPS_SOURCE, {
        type: "geojson",
        data: stopsGeoJson(latest.current.trip ? latest.current.itinerary : null),
      });
      map.addLayer({
        id: "route-stops",
        type: "circle",
        source: STOPS_SOURCE,
        minzoom: STOPS_MIN_ZOOM,
        paint: {
          "circle-color": "#ffffff",
          "circle-radius": ["interpolate", ["linear"], ["zoom"], STOPS_MIN_ZOOM, 2.5, 16, 4.5],
          "circle-stroke-color": "rgb(0 0 0 / 0.45)",
          "circle-stroke-width": 1,
        },
      });
      map.addLayer({
        id: "route-stops-label",
        type: "symbol",
        source: STOPS_SOURCE,
        minzoom: STOP_NAMES_MIN_ZOOM,
        layout: {
          "text-field": ["get", "name"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 12,
          "text-variable-anchor": ["left", "right"],
          "text-radial-offset": 0.8,
          "text-justify": "auto",
        },
        paint: { "text-color": "#202124", "text-halo-color": "#ffffff", "text-halo-width": 2 },
      });
      map.addLayer({
        id: "route-transit-label",
        type: "symbol",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "TRANSIT"],
        layout: {
          "symbol-placement": "line-center",
          "text-field": ["get", "label"],
          "text-font": ["Noto Sans Bold"],
          "text-size": 13,
        },
        paint: { "text-color": ["get", "fg"], "text-halo-color": ["get", "color"], "text-halo-width": 3 },
      });
      // Autobahn and highway numbers (A 100, B 5, L 40) mean nothing on a bike.
      for (const id of ROAD_SHIELDS) {
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", "none");
      }
      addTransitNetwork(map, "route-alt");
      addStationCards(
        map,
        () => latest.current.onRouteToStation,
        () => latest.current.onOpenStation,
      );
      addSavedPlacesLayer(map, "route-alt");
      setSavedPlaces(map, latest.current.savedPlaces ?? []);
      map.on("click", SAVED_PLACES_LAYER, (e) => {
        const id = e.features?.[0]?.properties?.id;
        if (typeof id === "string") latest.current.onSavedPlace?.(id);
      });
      map.on("mouseenter", SAVED_PLACES_LAYER, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", SAVED_PLACES_LAYER, () => (map.getCanvas().style.cursor = ""));
      applyLines(map);
      if (map.getLayer(BUILDINGS_3D)) map.setLayoutProperty(BUILDINGS_3D, "visibility", view3dRef.current ? "visible" : "none");
      readyRef.current = true;
    });

    // Only real gestures carry an originalEvent; our own easeTo calls don't.
    map.on("dragstart", (e) => {
      if (e.originalEvent) latest.current.onUserPan?.();
    });

    map.on("moveend", () => {
      // During a trip the camera moves every frame; the centre is only a search bias, not needed then.
      if (latest.current.trip) return;
      const c = map.getCenter();
      latest.current.onCenterChange?.({ lat: c.lat, lon: c.lng });
    });

    mapRef.current = map;
    setView3d(loadFlag(VIEW_3D_KEY, false));
    setNetwork(loadFlag(NETWORK_KEY, true));
    return () => {
      readyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // 2D / 3D: tilt and extruded buildings.
  useEffect(() => {
    const map = mapRef.current;
    togglesRef.current?.view3d.setAttribute("aria-pressed", String(view3d));
    if (!map) return;
    storeFlag(VIEW_3D_KEY, view3d);
    const apply = () => {
      if (map.getLayer(BUILDINGS_3D)) map.setLayoutProperty(BUILDINGS_3D, "visibility", view3d ? "visible" : "none");
      map.easeTo({ pitch: view3d ? PITCH_3D : 0, duration: 400 });
    };
    if (readyRef.current) apply();
  }, [view3d]);

  // S-Bahn and U-Bahn network.
  useEffect(() => {
    const map = mapRef.current;
    togglesRef.current?.network.setAttribute("aria-pressed", String(showNetwork));
    if (map && readyRef.current) applyLines(map);
    if (!trip) setNetworkOnTrip(false);
  }, [showNetwork, trip]);

  useEffect(() => {
    if (mapRef.current) storeFlag(NETWORK_KEY, network);
  }, [network]);

  // Route lines.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const update = () => {
      (map.getSource(ROUTE_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData(routeGeoJson(itinerary));
    };
    if (readyRef.current) update();
    else map.once("load", update);
  }, [itinerary]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const update = () => {
      (map.getSource(STOPS_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData(stopsGeoJson(trip ? itinerary : null));
    };
    if (readyRef.current) update();
    else map.once("load", update);
  }, [itinerary, trip]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const update = () => {
      (map.getSource(ALT_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData(
        alternativesGeoJson(trip ? [] : alternatives),
      );
    };
    if (readyRef.current) update();
    else map.once("load", update);
  }, [alternatives, trip]);

  useEffect(() => {
    const map = mapRef.current;
    if (map && readyRef.current) setSavedPlaces(map, savedPlaces ?? []);
  }, [savedPlaces]);

  // Start/end markers and camera. During a trip the camera follows the rider once there is a GPS fix.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // Fit to the map's current size (see the trip camera below).
    map.resize();
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    const points: [number, number][] = [];
    // Start: a white dot with a dark ring; destination: a red pin (Google Maps style).
    if (from) {
      const dot = document.createElement("div");
      dot.className = "start-marker";
      markersRef.current.push(new maplibregl.Marker({ element: dot }).setLngLat([from.lon, from.lat]).addTo(map));
      points.push([from.lon, from.lat]);
    }
    if (to) {
      markersRef.current.push(new maplibregl.Marker({ color: "#ea4335" }).setLngLat([to.lon, to.lat]).addTo(map));
      points.push([to.lon, to.lat]);
    }
    for (const leg of itinerary?.legs ?? []) points.push(...leg.geometry);
    if (trip && shownRef.current) return;
    const fitted = `${from?.lat},${from?.lon}>${to?.lat},${to?.lon}:${trip}:${routeKey(itinerary)}`;
    if (fitted === fittedRef.current) return;
    fittedRef.current = fitted;
    if (points.length === 1) {
      map.easeTo({ center: points[0], zoom: Math.max(map.getZoom(), 13) });
    } else if (points.length > 1) {
      const bounds = points.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(points[0], points[0]));
      // Jump straight there for a trip: the trip camera changes padding right after, which would cut an animation short.
      map.fitBounds(bounds, { padding: 60, maxZoom: 15, animate: !trip });
    }
  }, [from, to, itinerary, trip]);

  // A small chip at the street elevator where each bike leg meets a train (lib/elevators.ts): from
  // zoom 16, and never over a station sign. A chip is drawn above the map, so instead of being drawn
  // under the sign it gives way to it: hidden while a sign is drawn there (MapLibre's own collisions
  // decide which signs are), and back when there is room.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    elevatorMarkersRef.current.forEach((m) => m.remove());
    elevatorMarkersRef.current = (itinerary?.legs ?? []).flatMap((leg) => {
      if (!leg.elevator) return [];
      const { elevator } = leg;
      if (elevator.outOfService) return [outMarker(map, elevator, elevator.platform)];
      const el = document.createElement("div");
      el.className = "elevator-marker";
      el.innerHTML = ELEVATOR_SVG;
      const label = elevator.platform ? `Elevator, platform ${elevator.platform}` : "Elevator";
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", label);
      el.title = label;
      return [new maplibregl.Marker({ element: el }).setLngLat([elevator.lon, elevator.lat]).addTo(map)];
    });
    placeElevators(map, elevatorMarkersRef.current);
  }, [itinerary]);

  // Elevators out of service at the route's stations (Required or Preferred): the elevator chip, crossed out.
  const outKey = elevatorsOut.map((e) => `${e.lat},${e.lon}:${e.status ?? ""}`).join("|");
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    outMarkersRef.current.forEach((m) => m.remove());
    outMarkersRef.current = elevatorsOut.map((e) => outMarker(map, e));
    placeElevators(map, outMarkersRef.current);
    // The elevators, not the array: a new array with the same elevators keeps its chips.
  }, [outKey]);

  // The same chip, with steps, at each station of the route with stairs only (Required or Preferred).
  const stairsKey = stairs.map((s) => `${s.lat},${s.lon}`).join("|");
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    stairsMarkersRef.current.forEach((m) => m.remove());
    stairsMarkersRef.current = stairs.map((s) => {
      const el = document.createElement("div");
      el.className = "elevator-marker stairs-marker";
      el.innerHTML = STAIRS_SVG;
      const label = `Stairs only at ${s.station}${s.platform ? `, platform ${s.platform}` : ""}`;
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", label);
      el.title = label;
      return new maplibregl.Marker({ element: el }).setLngLat([s.lon, s.lat]).addTo(map);
    });
    placeElevators(map, stairsMarkersRef.current);
    // The stations, not the array: a new array with the same stations keeps its chips.
  }, [stairsKey]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let last = 0;
    const place = () => placeElevators(map, [...elevatorMarkersRef.current, ...stairsMarkersRef.current, ...outMarkersRef.current]);
    // While following the rider the map moves every frame: a few times a second is enough.
    const onMove = () => {
      const now = performance.now();
      if (now - last < 250) return;
      last = now;
      place();
    };
    map.on("idle", place);
    map.on("move", onMove);
    return () => {
      map.off("idle", place);
      map.off("move", onMove);
    };
  }, []);

  // Trip camera: room for the banner at the top and the bar at the bottom, and back
  // to a north-up map when the trip ends.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // The map area changes size between planner and trip. MapLibre misses that when it
    // happens right after the page loads (a trip resumed after reload), and the map is drawn stretched.
    map.resize();
    if (trip) {
      lastRiderRef.current = null;
      map.setPadding({ top: Math.round(map.getContainer().clientHeight * 0.4), bottom: 130, left: 0, right: 0 });
    } else {
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
      // Where the trip ended, if the rider was ever seen; otherwise as before.
      const last = lastRiderRef.current;
      map.easeTo({ pitch: pitch(), bearing: 0, duration: 400, ...(last ? { center: last, zoom: AFTER_TRIP_ZOOM } : {}) });
    }
  }, [trip]);

  // Recenter: fly back to the rider.
  useEffect(() => {
    const map = mapRef.current;
    const shown = shownRef.current;
    if (!map || !follow || !shown) return;
    map.easeTo({
      center: shown.position,
      zoom: FOLLOW_ZOOM,
      pitch: pitch(),
      bearing: shown.heading ?? map.getBearing(),
      duration: 600,
    });
  }, [follow]);

  // One leg tapped in the route card.
  useEffect(() => {
    const map = mapRef.current;
    const points = focusLeg ? itinerary?.legs[focusLeg.legIndex]?.geometry : undefined;
    if (!map || !points?.length) return;
    const bounds = points.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(points[0], points[0]));
    map.fitBounds(bounds, { padding: 50, maxZoom: 17 });
    // Only a new tap moves the map, not a new route, so the route isn't a dependency.
  }, [focusLeg]);

  // Where the user is, outside a trip: an HTML marker, so it shows at every zoom, as in Google Maps.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!me || trip) {
      meMarkerRef.current?.remove();
      meMarkerRef.current = null;
      return;
    }
    if (!meMarkerRef.current) {
      const dot = document.createElement("div");
      dot.className = "me-dot";
      dot.setAttribute("aria-label", "Your location");
      meMarkerRef.current = new maplibregl.Marker({ element: dot }).setLngLat(me).addTo(map);
    } else {
      meMarkerRef.current.setLngLat(me);
    }
  }, [me, trip]);

  // Rider position (trip mode).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!rider) {
      cancelAnimationFrame(frameRef.current);
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      shownRef.current = null;
      return;
    }

    lastRiderRef.current = rider.position;
    if (!userMarkerRef.current) {
      const puck = document.createElement("div");
      puck.className = "user-puck";
      puck.innerHTML = ARROW_SVG;
      // Rotation in map space: the arrow points to the real direction of travel even when the map turns.
      // Pitch in screen space: on the tilted map the puck stays round and readable instead of lying flat.
      userMarkerRef.current = new maplibregl.Marker({ element: puck, rotationAlignment: "map", pitchAlignment: "viewport" })
        .setLngLat(rider.position)
        .addTo(map);
      shownRef.current = { position: rider.position, heading: rider.heading };
      if (followRef.current) {
        map.easeTo({
          center: rider.position,
          zoom: FOLLOW_ZOOM,
          pitch: pitch(),
          bearing: rider.heading ?? 0,
          duration: 800,
        });
      }
    }

    const marker = userMarkerRef.current;
    const start = shownRef.current ?? { position: rider.position, heading: rider.heading };
    const target = rider;
    // Phones report about once a second; gliding over the same time keeps the motion continuous.
    const duration = 1000;
    const t0 = performance.now();
    cancelAnimationFrame(frameRef.current);

    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / duration);
      const position: LonLat = [
        start.position[0] + (target.position[0] - start.position[0]) * k,
        start.position[1] + (target.position[1] - start.position[1]) * k,
      ];
      let heading = target.heading;
      if (start.heading != null && target.heading != null) {
        heading = (start.heading + turnDelta(start.heading, target.heading) * k + 360) % 360;
      }
      shownRef.current = { position, heading };
      marker.setLngLat(position);
      marker.getElement().classList.toggle("no-heading", heading == null);
      if (heading != null) marker.setRotation(heading);
      // Skip frames while the camera is easing (recenter) or the user is pinching.
      if (followRef.current && !map.isMoving()) {
        map.jumpTo({ center: position, ...(heading != null ? { bearing: heading } : {}) });
      }
      if (k < 1) frameRef.current = requestAnimationFrame(step);
    };
    frameRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frameRef.current);
  }, [rider]);

  return <div ref={containerRef} className="map" />;
}

/** Each elevator chip shown from zoom 16, unless a station sign is drawn where it would be. */
/**
 * An elevator out of service now (DB FaSta): the elevator chip with a red cross, under the same
 * zoom and sign rules. A tap says so, with what DB says about it when anything.
 */
function outMarker(map: maplibregl.Map, elevator: ElevatorOut, platform?: string): maplibregl.Marker {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "elevator-marker out";
  el.innerHTML = `${ELEVATOR_SVG}<span class="out-cross" aria-hidden="true">❌</span>`;
  const label = `Elevator out of service${platform ? `, platform ${platform}` : ""}`;
  el.setAttribute("aria-label", label);
  el.title = label;
  const at: [number, number] = [elevator.lon, elevator.lat];
  el.addEventListener("click", (event) => {
    // The map's own taps (a place, another route) stay out of it.
    event.stopPropagation();
    new maplibregl.Popup({ closeButton: false, offset: 14, className: "elevator-popup", maxWidth: "240px" })
      .setLngLat(at)
      .setText(elevator.status ? `Out of service: ${elevator.status}` : "Out of service")
      .addTo(map);
  });
  return new maplibregl.Marker({ element: el }).setLngLat(at).addTo(map);
}

function placeElevators(map: maplibregl.Map, markers: maplibregl.Marker[]) {
  if (markers.length === 0) return;
  const close = map.getZoom() >= ELEVATOR_MIN_ZOOM;
  const layers = close ? SIGN_LAYERS.filter((id) => map.getLayer(id)) : [];
  for (const marker of markers) {
    let shown = close;
    if (shown && layers.length > 0) {
      const { x, y } = map.project(marker.getLngLat());
      const r = ELEVATOR_CLEAR_PX;
      const signs = map.queryRenderedFeatures(
        [
          [x - r, y - r],
          [x + r, y + r],
        ],
        { layers },
      );
      shown = !signs.some((f) => f.layer.id !== "poi_transit" || f.properties?.class === "rail");
    }
    marker.getElement().classList.toggle("hidden", !shown);
  }
}

/** The same route, whatever its bike legs' ends at station elevators: its trains and when they leave, its legs, and whether it goes round cobblestones. */
function routeKey(itinerary: Itinerary | null | undefined): string {
  if (!itinerary) return "";
  const legs = itinerary.legs.map((l) => (l.mode === "TRANSIT" ? `${l.lineName}@${l.startTime}` : `${l.mode}:${l.geometry[0]}`));
  return `${legs.join("|")}${itinerary.fewerCobbles ? "|round" : ""}`;
}
