"use client";

import * as maplibregl from "maplibre-gl";
import { useEffect, useRef } from "react";
import type { Itinerary, LatLon, Place } from "@/lib/contract";
import { BIKE_COLOR, legColor, legLabel } from "@/lib/format";
import type { LonLat } from "@/lib/geo";

// OpenFreeMap: free, no key, no cookies (docs/decisions.md T2). Its TileJSON
// supplies the OpenFreeMap / OpenMapTiles / OpenStreetMap attribution.
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const BERLIN: [number, number] = [13.405, 52.52];

// Copied into public/ by scripts/copy-maplibre-worker.mjs on npm install.
maplibregl.setWorkerUrl("/maplibre-gl-worker.mjs");

const ROUTE_SOURCE = "route";

interface Props {
  itinerary: Itinerary | null;
  from: Place | null;
  to: Place | null;
  onCenterChange?: (center: LatLon) => void;
  /** The rider's GPS position during a trip. */
  userPosition?: LonLat | null;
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
      properties: { mode: leg.mode, color: legColor(leg), label: leg.mode === "TRANSIT" ? legLabel(leg) : "" },
      geometry: { type: "LineString", coordinates: leg.geometry },
    })),
  };
}

export function RouteMap({ itinerary, from, to, onCenterChange, userPosition, trip = false, follow = false, onUserPan }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const latest = useRef({ itinerary, onCenterChange, onUserPan });
  latest.current = { itinerary, onCenterChange, onUserPan };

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
      map.addSource(ROUTE_SOURCE, { type: "geojson", data: routeGeoJson(latest.current.itinerary) });
      // White casing under every leg so lines stay readable on any background.
      map.addLayer({
        id: "route-casing",
        type: "line",
        source: ROUTE_SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#ffffff", "line-width": ["match", ["get", "mode"], "TRANSIT", 9, 7] },
      });
      map.addLayer({
        id: "route-transit",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "TRANSIT"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 6 },
      });
      map.addLayer({
        id: "route-bike",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "BIKE"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": BIKE_COLOR, "line-width": 4 },
      });
      map.addLayer({
        id: "route-walk",
        type: "line",
        source: ROUTE_SOURCE,
        filter: ["==", ["get", "mode"], "WALK"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 3, "line-dasharray": [1, 2] },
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
        paint: { "text-color": "#ffffff", "text-halo-color": ["get", "color"], "text-halo-width": 3 },
      });
      readyRef.current = true;
    });

    // Only real gestures carry an originalEvent; our own easeTo calls don't.
    map.on("dragstart", (e) => {
      if (e.originalEvent) latest.current.onUserPan?.();
    });

    map.on("moveend", () => {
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

  // Start/end markers and camera.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (trip) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    const points: [number, number][] = [];
    for (const [place, color] of [
      [from, "#111827"],
      [to, "#dc2626"],
    ] as const) {
      if (!place) continue;
      markersRef.current.push(new maplibregl.Marker({ color }).setLngLat([place.lon, place.lat]).addTo(map));
      points.push([place.lon, place.lat]);
    }
    for (const leg of itinerary?.legs ?? []) points.push(...leg.geometry);
    if (points.length === 1) {
      map.easeTo({ center: points[0], zoom: Math.max(map.getZoom(), 13) });
    } else if (points.length > 1) {
      const bounds = points.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(points[0], points[0]));
      map.fitBounds(bounds, { padding: 60, maxZoom: 15 });
    }
  }, [from, to, itinerary, trip]);

  // Rider position (trip mode).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!userPosition) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      return;
    }
    if (!userMarkerRef.current) {
      const dot = document.createElement("div");
      dot.className = "user-dot";
      userMarkerRef.current = new maplibregl.Marker({ element: dot });
      userMarkerRef.current.setLngLat(userPosition).addTo(map);
    } else {
      userMarkerRef.current.setLngLat(userPosition);
    }
    if (follow) map.easeTo({ center: userPosition, zoom: Math.max(map.getZoom(), 16), duration: 800 });
  }, [userPosition, follow]);

  return <div ref={containerRef} className="map" />;
}
