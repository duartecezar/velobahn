import * as maplibregl from "maplibre-gl";
import { STATION_LAYERS } from "./transit-network";

// A small card with a station's name: on hover with a mouse, on a tap on a phone. It closes
// on a tap elsewhere or when the map moves. The card has an empty part under the name
// (`.station-card-more`) for what a later version adds, such as the next departures.

/** A tap this close to a sign counts: the signs are small for a finger. */
const TAP_SLOP_PX = 12;

export interface StationCardContent {
  name: string;
  /** "S", "U" or "SU". */
  kind: string;
}

/** The card's element; `more` is where extra content goes, empty for now. */
export function stationCardElement({ name, kind }: StationCardContent): { root: HTMLElement; more: HTMLElement } {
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
  const more = document.createElement("div");
  more.className = "station-card-more";
  root.append(title, more);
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

/** Station cards on hover and tap. Call once the transit network layers exist. */
export function addStationCards(map: maplibregl.Map) {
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
    const key = `${name}@${at.join(",")}`;
    popup.setLngLat(at);
    if (shown !== key || !popup.isOpen()) {
      popup.setDOMContent(stationCardElement({ name, kind }).root);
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
    if (!station) return hide();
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
