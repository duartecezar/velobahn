// Builds public/transit-berlin.json: every S-Bahn and U-Bahn line and station in
// Berlin and around it, from OpenStreetMap (© OpenStreetMap contributors, ODbL).
// The app draws it under the route (components/transit-network.ts).
//
// Run by hand when the network changes; the app itself never calls Overpass:
//   node scripts/build-transit-network.mjs            # one Overpass request
//   node scripts/build-transit-network.mjs saved.json # reuse a saved response

import { readFile, writeFile } from "node:fs/promises";

const OVERPASS = "https://overpass-api.de/api/interpreter";
const USER_AGENT = "bike-project (contact: duartecezar51@gmail.com)";
// Oranienburg to Königs Wusterhausen, Potsdam to Strausberg.
const BBOX = "52.25,12.9,52.8,13.95";
const QUERY = `[out:json][timeout:180];
(
  relation["type"="route"]["route"="subway"]["ref"~"^U[0-9]+$"](${BBOX});
  relation["type"="route"]["route"="light_rail"]["ref"~"^S[0-9]+$"](${BBOX});
)->.r;
.r out geom;
node(r.r)->.n;
.n out body;`;

/** Points closer than this to the simplified line are dropped (about 8 m). */
const TOLERANCE_DEG = 0.00007;
/** Stops with the same name closer than this are one station (about 500 m). */
const SAME_STATION_DEG = 0.0045;

async function overpass() {
  const path = process.argv[2];
  if (path) return JSON.parse(await readFile(path, "utf8"));
  const res = await fetch(OVERPASS, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ data: QUERY }),
  });
  if (!res.ok) throw new Error(`Overpass: HTTP ${res.status}`);
  return res.json();
}

/** Douglas–Peucker on [lon, lat] points, in degrees (fine at this scale). */
function simplify(points) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [x1, y1] = points[a];
    const [x2, y2] = points[b];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1e-12;
    let worst = 0;
    let index = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * points[i][0] - dx * points[i][1] + x2 * y1 - y2 * x1) / len;
      if (d > worst) [worst, index] = [d, i];
    }
    if (worst > TOLERANCE_DEG) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

const round = ([lon, lat]) => [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];

/** "S+U Alexanderplatz Bhf (Berlin)" → "Alexanderplatz"; the sign shows S or U. */
function stationName(name) {
  return name
    .replace(/^(S\+U|S|U)\s+/, "")
    .replace(/\s+\(Berlin\)$/, "")
    .replace(/\s+Bhf$/, "")
    .trim();
}

const data = await overpass();
const nodes = new Map(data.elements.filter((e) => e.type === "node").map((n) => [n.id, n]));
const relations = data.elements.filter((e) => e.type === "relation");

// Track ways and the lines that run on them; both directions of a line share most of them.
const ways = new Map();
// Stops by station name.
const stops = new Map();
for (const rel of relations) {
  const ref = rel.tags.ref;
  const kind = ref[0];
  for (const m of rel.members) {
    if (m.type === "way" && m.role === "" && m.geometry) {
      const way = ways.get(m.ref) ?? { points: m.geometry.map((p) => [p.lon, p.lat]), refs: new Set() };
      way.refs.add(ref);
      ways.set(m.ref, way);
    } else if (m.type === "node" && m.role.startsWith("stop")) {
      const node = nodes.get(m.ref);
      if (!node?.tags?.name) continue;
      const name = stationName(node.tags.name);
      const list = stops.get(name) ?? [];
      list.push({ lon: node.lon, lat: node.lat, kind });
      stops.set(name, list);
    }
  }
}

// Each track way is drawn once, in the colour of the first line on it (S1 before S2,
// S41 before S42, ...), and grouped per line to keep the file small.
const byRef = new Map();
let points = 0;
for (const way of ways.values()) {
  const line = simplify(way.points).map(round);
  points += line.length;
  const [ref] = [...way.refs].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  byRef.set(ref, [...(byRef.get(ref) ?? []), line]);
}
const features = [...byRef].map(([ref, lines]) => ({
  type: "Feature",
  properties: { ref },
  geometry: { type: "MultiLineString", coordinates: lines },
}));

let stations = 0;
for (const [name, list] of stops) {
  // Usually one place per name; a name used twice far apart becomes two stations.
  const groups = [];
  for (const stop of list) {
    const group = groups.find((g) => Math.abs(g[0].lon - stop.lon) < SAME_STATION_DEG && Math.abs(g[0].lat - stop.lat) < SAME_STATION_DEG);
    if (group) group.push(stop);
    else groups.push([stop]);
  }
  for (const group of groups) {
    const kinds = new Set(group.map((s) => s.kind));
    const kind = kinds.has("S") && kinds.has("U") ? "SU" : [...kinds][0];
    const lon = group.reduce((sum, s) => sum + s.lon, 0) / group.length;
    const lat = group.reduce((sum, s) => sum + s.lat, 0) / group.length;
    features.push({ type: "Feature", properties: { name, kind }, geometry: { type: "Point", coordinates: round([lon, lat]) } });
    stations++;
  }
}

const out = new URL("../public/transit-berlin.json", import.meta.url);
const json = JSON.stringify({
  type: "FeatureCollection",
  attribution: "© OpenStreetMap contributors (ODbL)",
  features,
});
await writeFile(out, json + "\n");
console.log(`${ways.size} track ways (${points} points), ${stations} stations, ${(json.length / 1024).toFixed(0)} KB`);
