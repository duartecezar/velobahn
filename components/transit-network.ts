import type * as maplibregl from "maplibre-gl";
import { NETWORK_LINE_COLORS } from "@/lib/line-colors";

// Every S-Bahn and U-Bahn line and station, drawn quietly under the route, as
// Google Maps does. Built from OpenStreetMap by scripts/build-transit-network.mjs.
const DATA_URL = "/transit-berlin.json";
const SOURCE = "transit-network";
export const NETWORK_LAYERS = ["transit-network-lines", "transit-network-stations"] as const;

// Same signs as in the route cards (.mode-s / .mode-u).
const S_GREEN = "#008d4f";
const U_BLUE = "#115d91";
const BADGE_PX = 18;
// Lines and signs go together, once the towns around Berlin start to fill the screen.
const MIN_ZOOM = 9.3;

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
    ctx.font = `800 ${13 * ratio}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(kind, x + size / 2, size / 2 + ratio / 2);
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
      id: NETWORK_LAYERS[0],
      type: "line",
      source: SOURCE,
      minzoom: MIN_ZOOM,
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
        "line-width": ["interpolate", ["linear"], ["zoom"], MIN_ZOOM, 1.2, 14, 2.5, 17, 3.5],
        "line-opacity": 0.85,
      },
    },
    firstLabel,
  );
  map.addLayer(
    {
      id: NETWORK_LAYERS[1],
      type: "symbol",
      source: SOURCE,
      minzoom: MIN_ZOOM,
      filter: ["has", "kind"],
      layout: {
        "icon-image": ["concat", "station-", ["get", "kind"]],
        "icon-size": ["interpolate", ["linear"], ["zoom"], MIN_ZOOM, 0.55, 12, 0.8, 15, 1],
        // Names only close in, and only where they fit.
        "text-field": ["step", ["zoom"], "", 14, ["get", "name"]],
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "text-anchor": "left",
        "text-offset": [1.1, 0],
        "text-optional": true,
      },
      paint: { "text-color": "#3c4043", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
    },
    beforeRoute,
  );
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
