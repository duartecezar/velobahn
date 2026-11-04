import type * as maplibregl from "maplibre-gl";

// Saved places on the map, as in Google Maps: under the route, and giving way to each
// other when zoomed out. MapLibre's own text can't draw colour emoji, and HTML markers
// would sit on top of the route, so each icon is drawn once to an image for a symbol layer.
const SOURCE = "saved-places";
const LAYER = "saved-places";
const ICON_PX = 28;

export interface MapSavedPlace {
  id: string;
  name: string;
  icon: string;
  lat: number;
  lon: number;
}

/** The emoji on a white circle, so it reads on any part of the map. */
function iconImage(emoji: string): { width: number; height: number; data: Uint8ClampedArray } {
  const ratio = 2;
  const size = ICON_PX * ratio;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = "rgb(0 0 0 / 0.3)";
  ctx.lineWidth = ratio / 2;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - ratio, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.font = `${16 * ratio}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(emoji, size / 2, size / 2 + ratio);
  return { width: size, height: size, data: ctx.getImageData(0, 0, size, size).data };
}

/** Adds the layer just below the route. Called once the style has loaded. */
export function addSavedPlacesLayer(map: maplibregl.Map, beforeRoute: string) {
  map.addSource(SOURCE, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer(
    {
      id: LAYER,
      type: "symbol",
      source: SOURCE,
      minzoom: 10,
      layout: {
        "icon-image": ["get", "image"],
        "icon-size": ["interpolate", ["linear"], ["zoom"], 10, 0.7, 14, 1],
        // Home and Work win when icons would overlap.
        "symbol-sort-key": ["get", "order"],
        // Names only close in, and only where they fit.
        "text-field": ["step", ["zoom"], "", 14, ["get", "name"]],
        "text-font": ["Noto Sans Regular"],
        "text-size": 12,
        "text-anchor": "left",
        "text-offset": [1.4, 0],
        "text-optional": true,
      },
      paint: { "text-color": "#3c4043", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
    },
    beforeRoute,
  );
}

export function setSavedPlaces(map: maplibregl.Map, places: MapSavedPlace[]) {
  for (const { icon } of places) {
    const image = `saved-${icon}`;
    if (!map.hasImage(image)) map.addImage(image, iconImage(icon), { pixelRatio: 2 });
  }
  (map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData({
    type: "FeatureCollection",
    features: places.map((p, order) => ({
      type: "Feature",
      properties: { name: p.name, image: `saved-${p.icon}`, order },
      geometry: { type: "Point", coordinates: [p.lon, p.lat] },
    })),
  });
}
