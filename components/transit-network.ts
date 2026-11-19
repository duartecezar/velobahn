import type * as maplibregl from "maplibre-gl";
import { NETWORK_LINE_COLORS } from "@/lib/line-colors";

// Every S-Bahn and U-Bahn line and station, drawn quietly under the route, as
// Google Maps does. Built from OpenStreetMap by scripts/build-transit-network.mjs.
const DATA_URL = "/transit-berlin.json";
const SOURCE = "transit-network";
const LINES_LAYER = "transit-network-lines";
const S_STATIONS_LAYER = "transit-network-stations-s";
const U_STATIONS_LAYER = "transit-network-stations-u";
export const NETWORK_LAYERS = [LINES_LAYER, S_STATIONS_LAYER, U_STATIONS_LAYER] as const;
export const STATION_LAYERS = [S_STATIONS_LAYER, U_STATIONS_LAYER];
// The base map's own railways, from its "liberty" style.
const BASE_MAP_RAIL_LAYERS = ["tunnel", "road", "bridge"].flatMap((place) =>
  ["major", "transit"].flatMap((kind) => [`${place}_${kind}_rail`, `${place}_${kind}_rail_hatching`]),
);

// Same signs as in the route cards (.mode-s / .mode-u).
const S_GREEN = "#008d4f";
const U_BLUE = "#115d91";
const BADGE_PX = 15;
// When each part appears, read off Google Maps' transit layer (its zoom numbers are one higher than ours).
const LINES_MIN_ZOOM = 9;
const S_STATIONS_MIN_ZOOM = 11;
const U_STATIONS_MIN_ZOOM = 12;

/** A station sign: a green S circle, a blue U square, or both side by side. */
function badge(kinds: ("S" | "U")[]): { width: number; height: number; data: Uint8ClampedArray } {
  const ratio = 3;
  const size = BADGE_PX * ratio;
  const gap = 2 * ratio;
  const canvas = document.createElement("canvas");
  canvas.width = kinds.length * size + (kinds.length - 1) * gap;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  kinds.forEach((kind, i) => {
    const x = i * (size + gap);
    ctx.fillStyle = kind === "S" ? S_GREEN : U_BLUE;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = ratio;
    ctx.beginPath();
    if (kind === "S") ctx.arc(x + size / 2, size / 2, size / 2 - ratio / 2, 0, Math.PI * 2);
    else ctx.roundRect(x + ratio / 2, ratio / 2, size - ratio, size - ratio, 3 * ratio);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = `800 ${11 * ratio}px system-ui, sans-serif`;
    // The letter's own ink is centred, measured in the font the phone has: "middle" alone
    // centres the font's whole line, which leaves the letter off centre by a font's taste.
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    const ink = ctx.measureText(kind);
    const left = x + size / 2 - (ink.actualBoundingBoxRight - ink.actualBoundingBoxLeft) / 2;
    const baseline = size / 2 + (ink.actualBoundingBoxAscent - ink.actualBoundingBoxDescent) / 2;
    ctx.fillText(kind, left, baseline);
  });
  const { width, height } = canvas;
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}

/**
 * Adds the network below the route layers: lines under the map's own names,
 * station signs above them. Called once the style has loaded.
 */
export function addTransitNetwork(map: maplibregl.Map, beforeRoute: string) {
  if (map.getSource(SOURCE)) return;
  for (const kinds of [["S"], ["U"], ["S", "U"]] as ("S" | "U")[][]) {
    map.addImage(`station-${kinds.join("")}`, badge(kinds), { pixelRatio: 3 });
  }
  map.addSource(SOURCE, { type: "geojson", data: DATA_URL });
  // Above streets and buildings (U-Bahn lines run under them), below the street and place names.
  const layers = map.getStyle().layers;
  let lastArea = 0;
  layers.forEach((l, i) => {
    if (l.type === "fill" || l.type === "fill-extrusion") lastArea = i;
  });
  const firstLabel = layers.slice(lastArea).find((l) => l.type === "symbol")?.id;
  map.addLayer(
    {
      id: LINES_LAYER,
      type: "line",
      source: SOURCE,
      minzoom: LINES_MIN_ZOOM,
      filter: ["has", "ref"],
      layout: { "line-join": "round", "line-cap": "round" },
      paint: {
        "line-color": [
          "match",
          ["get", "ref"],
          ...NETWORK_LINE_COLORS.flat(),
          "#5f6368",
        ] as unknown as maplibregl.ExpressionSpecification,
        // Thin, so streets and the route stay readable.
        "line-width": ["interpolate", ["linear"], ["zoom"], LINES_MIN_ZOOM, 0.8, 11, 1.2, 13, 1.8, 16, 3],
        "line-opacity": 0.85,
      },
    },
    firstLabel,
  );
  const stations = (
    id: string,
    minzoom: number,
    filter: maplibregl.ExpressionSpecification,
  ): maplibregl.SymbolLayerSpecification => ({
    id,
    type: "symbol",
    source: SOURCE,
    minzoom,
    filter,
    layout: {
      "icon-image": ["concat", "station-", ["get", "kind"]],
      "icon-size": ["interpolate", ["linear"], ["zoom"], 11, 0.7, 13, 0.75, 15, 1],
      // Names only close in, and only where they fit.
      "text-field": ["step", ["zoom"], "", 14, ["get", "name"]],
      "text-font": ["Noto Sans Regular"],
      "text-size": 11,
      "text-anchor": "left",
      "text-offset": [1.1, 0],
      "text-optional": true,
    },
    paint: { "text-color": "#3c4043", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
  });
  map.addLayer(stations(S_STATIONS_LAYER, S_STATIONS_MIN_ZOOM, ["in", ["get", "kind"], ["literal", ["S", "SU"]]]), beforeRoute);
  map.addLayer(stations(U_STATIONS_LAYER, U_STATIONS_MIN_ZOOM, ["==", ["get", "kind"], "U"]), beforeRoute);
}

export function setTransitNetworkVisible(map: maplibregl.Map, visible: boolean) {
  for (const id of NETWORK_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
  }
  // The base map's own train station icons would sit on top of the S/U signs.
  if (map.getLayer("poi_transit")) {
    const classes = visible ? ["airport", "bus"] : ["airport", "bus", "rail"];
    map.setFilter("poi_transit", ["match", ["get", "class"], classes, true, false]);
  }
}

export function setBaseMapRailVisible(map: maplibregl.Map, visible: boolean) {
  for (const id of BASE_MAP_RAIL_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
  }
}
