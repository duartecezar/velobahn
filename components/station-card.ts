import * as maplibregl from "maplibre-gl";
import type { Place } from "@/lib/contract";
import { shortStationName } from "@/lib/format";
import { STATION_LAYERS } from "./transit-network";

// A small card with a station's name: on hover with a mouse, and on a tap during a trip. It
// closes on a tap elsewhere or when the map moves. Under the name, "Route here" plans a route
// to the station. Outside a trip, a tap opens the station's sheet with its next departures
// instead (components/StationSheet.tsx), so they are fetched only on a tap, never on hover.

/** A tap this close to a sign counts: the signs are small for a finger. */
const TAP_SLOP_PX = 12;

export interface StationCardContent {
  name: string;
  /** "S", "U" or "SU". */
  kind: string;
}

/** A station tapped on the map. */
export interface StationTap extends StationCardContent {
  at: [number, number];
}

/** The station as a destination, under its short name. */
export function stationPlace(name: string, [lon, lat]: [number, number]): Place {
  return { id: `station:${lon.toFixed(5)},${lat.toFixed(5)}`, kind: "stop", name: shortStationName(name), lat, lon };
}

/** The card's element; `more` is where extra content goes, empty for now. Without `onRoute`, no "Route here". */
export function stationCardElement({ name, kind }: StationCardContent, onRoute?: () => void): { root: HTMLElement; more: HTMLElement } {
  const root = document.createElement("div");
  root.className = "station-card";
  const title = document.createElement("div");
  title.className = "station-card-title";
  for (const sign of kind.split("")) {
    const badge = document.createElement("span");
    badge.className = `mode-sign mode-${sign.toLowerCase()}`;
    badge.setAttribute("aria-hidden", "true");
    badge.textContent = sign;
    title.append(badge);
  }
  const label = document.createElement("b");
  label.textContent = name;
  title.append(label);
  root.append(title);
  if (onRoute) {
    const route = document.createElement("button");
    route.type = "button";
    route.className = "station-card-route";
    route.textContent = "Route here";
    route.addEventListener("click", onRoute);
    root.append(route);
  }
  const more = document.createElement("div");
  more.className = "station-card-more";
  root.append(more);
  return { root, more };
}

function stationAt(map: maplibregl.Map, point: maplibregl.Point, slop: number): maplibregl.MapGeoJSONFeature | undefined {
  const layers = STATION_LAYERS.filter((id) => map.getLayer(id));
  if (layers.length === 0) return undefined;
  const box: [maplibregl.PointLike, maplibregl.PointLike] = [
    [point.x - slop, point.y - slop],
    [point.x + slop, point.y + slop],
  ];
  return map.queryRenderedFeatures(box, { layers })[0];
}

/**
 * Station cards on hover and tap. Call once the transit network layers exist. `routeTo` gives
 * what "Route here" does at the time of the tap; without it (on a trip), the card has no button.
 * `open` gives what a tap does instead of the card: open the station's sheet, or close it
 * (null) on a tap elsewhere on the map; without it (on a trip), a tap shows the card.
 */
export function addStationCards(
  map: maplibregl.Map,
  routeTo: () => ((station: Place) => void) | undefined,
  open: () => ((station: StationTap | null) => void) | undefined,
) {
  const popup = new maplibregl.Popup({
    closeButton: false,
    closeOnClick: false,
    closeOnMove: true,
    offset: 12,
    maxWidth: "260px",
    className: "station-popup",
  });
  // Opened by a tap or click, it stays until a tap elsewhere; opened by hover, it follows the mouse.
  let pinned = false;
  let shown: string | null = null;

  const show = (feature: maplibregl.MapGeoJSONFeature) => {
    const { name, kind } = feature.properties as { name?: unknown; kind?: unknown };
    if (typeof name !== "string" || typeof kind !== "string") return;
    const at = (feature.geometry as GeoJSON.Point).coordinates as [number, number];
    const onRoute = routeTo();
    const key = `${name}@${at.join(",")}:${onRoute ? "route" : ""}`;
    popup.setLngLat(at);
    if (shown !== key || !popup.isOpen()) {
      const route = onRoute
        ? () => {
            hide();
            routeTo()?.(stationPlace(name, at));
          }
        : undefined;
      popup.setDOMContent(stationCardElement({ name, kind }, route).root);
      shown = key;
    }
    if (!popup.isOpen()) popup.addTo(map);
  };
  const hide = () => {
    pinned = false;
    shown = null;
    popup.remove();
  };
  popup.on("close", () => {
    pinned = false;
    shown = null;
  });

  // A tap anywhere outside the card closes it, the form under the map included; a tap on a sign opens it again.
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (popup.isOpen() && !popup.getElement()?.contains(e.target as Node)) hide();
    },
    true,
  );
  map.on("click", (e) => {
    const station = stationAt(map, e.point, TAP_SLOP_PX);
    const sheet = open();
    if (!station) {
      sheet?.(null);
      return hide();
    }
    if (sheet) {
      const { name, kind } = station.properties as { name?: unknown; kind?: unknown };
      if (typeof name !== "string" || typeof kind !== "string") return;
      hide();
      sheet({ name, kind, at: (station.geometry as GeoJSON.Point).coordinates as [number, number] });
      return;
    }
    show(station);
    pinned = true;
  });
  let hovering = false;
  map.on("mousemove", (e) => {
    const station = stationAt(map, e.point, 2);
    // Only on entering and leaving a sign, so the cursor of other layers is left alone.
    if (!!station !== hovering) {
      hovering = !!station;
      map.getCanvas().style.cursor = hovering ? "pointer" : "";
    }
    if (pinned) return;
    if (station) show(station);
    else if (popup.isOpen()) hide();
  });
}
