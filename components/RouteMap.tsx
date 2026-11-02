"use client";

import * as maplibregl from "maplibre-gl";
import { useEffect, useRef } from "react";
import type { Itinerary, LatLon, Place } from "@/lib/contract";
import { ALT_ROUTE_COLOR, BIKE_CASING_COLOR, BIKE_COLOR, formatDuration, legColor, legLabel } from "@/lib/format";
import type { LonLat } from "@/lib/geo";
import { lineStyle } from "@/lib/line-colors";

// OpenFreeMap: free, no key, no cookies (docs/decisions.md T2). Its TileJSON
// supplies the OpenFreeMap / OpenMapTiles / OpenStreetMap attribution.
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const BERLIN: [number, number] = [13.405, 52.52];

// Copied into public/ by scripts/copy-maplibre-worker.mjs on npm install.
maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

const ROUTE_SOURCE = "route";
const ALT_SOURCE = "route-alternatives";
/** Camera while following the rider: close, tilted, map turned to the direction of travel. */
const FOLLOW_ZOOM = 17;
const FOLLOW_PITCH = 45;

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
  onCenterChange?: (center: LatLon) => void;
  /** The rider's GPS position during a trip. */
  rider?: RiderFix | null;
  /** A trip is in progress: the camera belongs to the rider, not the whole route. */
  trip?: boolean;
  /** Keep the camera on the rider. */
  follow?: boolean;
  /** The user dragged the map, so it should stop following. */
  onUserPan?: () => void;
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
  onCenterChange,
  rider,
  trip = false,
  follow = false,
  onUserPan,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  // The rider glides from the last drawn position to each new GPS fix instead of jumping.
  const shownRef = useRef<{ position: LonLat; heading: number | null } | null>(null);
  const frameRef = useRef(0);
  const followRef = useRef(follow);
  followRef.current = follow;
  const latest = useRef({ itinerary, alternatives, onSelect, onCenterChange, onUserPan, trip });
  latest.current = { itinerary, alternatives, onSelect, onCenterChange, onUserPan, trip };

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

    map.on("load", () => {
      // Other options first, so the selected route is drawn on top (as in Apple Maps / Google Maps).
      map.addSource(ALT_SOURCE, { type: "geojson", data: alternativesGeoJson(latest.current.alternatives) });
      map.addLayer({
        id: "route-alt",
        type: "line",
        source: ALT_SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ALT_ROUTE_COLOR, "line-width": 6, "line-opacity": 0.9 },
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
      // Casing under each line: dark blue around bike legs, white around transit lines.
      map.addLayer({
        id: "route-casing",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["!=", ["get", "mode"], "WALK"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": ["match", ["get", "mode"], "TRANSIT", "#ffffff", BIKE_CASING_COLOR],
          "line-width": 9,
        },
      });
      map.addLayer({
        id: "route-transit",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "TRANSIT"],
        layout: { "line-join": "round", "line-cap": "round" },
        // Solid, in the line's own colour, as in Google Maps.
        paint: { "line-color": ["get", "color"], "line-width": 6 },
      });
      map.addLayer({
        id: "route-bike",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "BIKE"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": BIKE_COLOR, "line-width": 6 },
      });
      // Pushing the bike: blue dots, like walking in Google Maps.
      map.addLayer({
        id: "route-walk",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "WALK"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": BIKE_COLOR, "line-width": 5, "line-dasharray": [0.1, 1.8] },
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
    return () => {
      readyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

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
      (map.getSource(ALT_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData(
        alternativesGeoJson(trip ? [] : alternatives),
      );
    };
    if (readyRef.current) update();
    else map.once("load", update);
  }, [alternatives, trip]);

  // Start/end markers and camera.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (trip) return;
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
    if (points.length === 1) {
      map.easeTo({ center: points[0], zoom: Math.max(map.getZoom(), 13) });
    } else if (points.length > 1) {
      const bounds = points.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(points[0], points[0]));
      map.fitBounds(bounds, { padding: 60, maxZoom: 15 });
    }
  }, [from, to, itinerary, trip]);

  // Trip camera: room for the instruction card at the bottom, and back to a flat,
  // north-up map when the trip ends.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (trip) {
      map.setPadding({ top: Math.round(map.getContainer().clientHeight * 0.4), bottom: 130, left: 0, right: 0 });
    } else {
      map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
      map.easeTo({ pitch: 0, bearing: 0, duration: 400 });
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
      pitch: FOLLOW_PITCH,
      bearing: shown.heading ?? map.getBearing(),
      duration: 600,
    });
  }, [follow]);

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
          pitch: FOLLOW_PITCH,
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
