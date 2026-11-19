"use client";

import * as maplibregl from "maplibre-gl";
import { useEffect, useRef } from "react";
import type { TrackPart } from "@/lib/history";
import { STYLE_URL } from "./RouteMap";
import { partColor } from "./TrackThumb";

// A trip's trace on the map, framed to fit, in the same colours as the route: the bike in
// indigo, trains in their line's colour, a dot where it started and a ring where it ended.
// Only the map tiles are fetched; the trace comes from this device.

/** Room round the trace; more at the bottom, where the map's credit sits. */
const PADDING = { top: 30, right: 30, bottom: 44, left: 30 };

export function TripMap({ track }: { track: TrackPart[] }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = ref.current;
    if (!container || track.length === 0) return;
    const all = track.flatMap((p) => p.points);
    const bounds = all.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(all[0], all[0]));
    const map = new maplibregl.Map({
      container,
      style: STYLE_URL,
      bounds,
      fitBoundsOptions: { padding: PADDING, maxZoom: 16 },
      attributionControl: false,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }));
    map.on("load", () => {
      // The sheet may have finished opening after the map was made: framed again at its real size.
      map.resize();
      map.fitBounds(bounds, { padding: PADDING, maxZoom: 16, animate: false });
      // The credit folds into its "i" button, so it doesn't cover the end of the trip.
      container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show");
      const first = track[0];
      const last = track[track.length - 1];
      map.addSource("trip", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: track.map((part) => ({
            type: "Feature",
            properties: { color: partColor(part) },
            geometry: { type: "LineString", coordinates: part.points },
          })),
        },
      });
      map.addSource("trip-ends", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { end: false, color: partColor(first) },
              geometry: { type: "Point", coordinates: first.points[0] },
            },
            {
              type: "Feature",
              properties: { end: true, color: partColor(last) },
              geometry: { type: "Point", coordinates: last.points.at(-1)! },
            },
          ],
        },
      });
      const round = { "line-cap": "round", "line-join": "round" } as const;
      map.addLayer({
        id: "trip-casing",
        type: "line",
        source: "trip",
        layout: round,
        paint: { "line-color": "#ffffff", "line-width": 8 },
      });
      map.addLayer({
        id: "trip-line",
        type: "line",
        source: "trip",
        layout: round,
        paint: { "line-color": ["get", "color"], "line-width": 5 },
      });
      map.addLayer({
        id: "trip-ends",
        type: "circle",
        source: "trip-ends",
        paint: {
          "circle-radius": 6,
          // The start a full dot, the end a ring.
          "circle-color": ["case", ["get", "end"], "#ffffff", ["get", "color"]],
          "circle-stroke-color": ["case", ["get", "end"], ["get", "color"], "#ffffff"],
          "circle-stroke-width": ["case", ["get", "end"], 3.5, 2],
        },
      });
    });
    return () => map.remove();
  }, [track]);

  return <div ref={ref} className="history-map" />;
}
