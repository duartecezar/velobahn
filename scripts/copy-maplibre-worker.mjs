// MapLibre GL v6 loads its web worker from a URL that bundlers cannot resolve,
// so we serve a copy from public/ (see setWorkerUrl in components/RouteMap.tsx).
import { copyFileSync, mkdirSync } from "node:fs";

mkdirSync("public", { recursive: true });
copyFileSync("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", "public/maplibre-gl-worker.mjs");
