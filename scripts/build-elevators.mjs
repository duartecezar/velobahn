// Builds lib/server/data/elevators.json: the elevators of the S-Bahn, U-Bahn and regional stations
// in the VBB Berlin area (A/B/C), and the platforms each one serves (© OpenStreetMap contributors,
// ODbL). With a bike the elevator is the way in: bikes are banned on S-Bahn escalators. Our
// server ends a bike leg to a station at the elevator of the train's platform with it
// (lib/server/elevators.ts).
//
// Run by hand now and then; the app itself never calls Overpass:
//   node scripts/build-elevators.mjs            # one Overpass request
//   node scripts/build-elevators.mjs saved.json # reuse a saved response
//
// An elevator serves a platform at one of its own levels within 40 m of it (one elevator can serve
// two lines on two levels). Only elevators that reach the street (level 0, or no level tagged)
// with a way a bike can be pushed on within 25 m are kept, and only near a train platform.

import { readFile, writeFile } from "node:fs/promises";

const OVERPASS = "https://overpass-api.de/api/interpreter";
const USER_AGENT = "bike-project (contact: duartecezar51@gmail.com)";
// Berlin with the VBB's zones B and C around it.
const BBOX = "52.30,12.95,52.72,13.85";
const QUERY = `[out:json][timeout:300][bbox:${BBOX}];
(node["highway"="elevator"];way["highway"="elevator"];)->.el;
(
  way["railway"="platform"];
  relation["railway"="platform"];
  way["public_transport"="platform"]["bus"!="yes"]["tram"!="yes"]["highway"!="bus_stop"]["railway"!="platform"];
  relation["public_transport"="platform"]["bus"!="yes"]["tram"!="yes"];
)->.pl;
way["railway"="platform_edge"]->.edge;
(node["railway"~"^(station|halt)$"];way["railway"~"^(station|halt)$"];)->.st;
way(around.el:40)["highway"]->.hw;
.el out center tags;
.pl out geom;
.edge out geom;
.st out center tags;
.hw out tags geom;`;

/** An elevator serves a platform this close, at one of its levels. */
const SERVES_M = 40;
/** A way to push the bike to, this close to the elevator's street end. */
const REACH_M = 25;
/** The street an elevator opens onto, named in the route card, this close. */
const STREET_M = 40;
/** Elevators further than this from every train platform (shops, offices) are left out. */
const NEAR_PLATFORM_M = 150;
const NO_BIKE = new Set(["steps", "elevator", "corridor", "platform", "escalator", "bus_stop", "proposed", "construction", "motorway", "motorway_link", "trunk", "trunk_link"]);
const STREETS = new Set(["primary", "secondary", "tertiary", "residential", "unclassified", "living_street", "pedestrian", "primary_link", "secondary_link", "tertiary_link"]);

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
const dist = (a, b) => Math.hypot(rad(b[0] - a[0]) * Math.cos(rad((a[1] + b[1]) / 2)), rad(b[1] - a[1])) * R;
function segDist(p, a, b) {
  const k = Math.cos(rad(p[1]));
  const [ax, ay, bx, by] = [(a[0] - p[0]) * k, a[1] - p[1], (b[0] - p[0]) * k, b[1] - p[1]];
  const [dx, dy] = [bx - ax, by - ay];
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len));
  return rad(Math.hypot(ax + t * dx, ay + t * dy)) * R;
}
function inside(p, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[j];
    if (y1 > p[1] !== y2 > p[1] && p[0] < ((x2 - x1) * (p[1] - y1)) / (y2 - y1) + x1) c = !c;
  }
  return c;
}
/** Metres from a point to a shape made of lines (a closed one counts its inside as 0). */
function shapeDist(p, lines) {
  let best = Infinity;
  for (const l of lines) {
    if (l.length >= 4 && l[0][0] === l.at(-1)[0] && l[0][1] === l.at(-1)[1] && inside(p, l)) return 0;
    if (l.length === 1) best = Math.min(best, dist(p, l[0]));
    for (let i = 1; i < l.length; i++) best = Math.min(best, segDist(p, l[i - 1], l[i]));
  }
  return best;
}
const linesOf = (e) =>
  e.geometry
    ? [e.geometry.filter(Boolean).map((g) => [g.lon, g.lat])]
    : (e.members ?? []).filter((m) => m.geometry).map((m) => m.geometry.filter(Boolean).map((g) => [g.lon, g.lat]));
const centreOf = (e) => (e.center ? [e.center.lon, e.center.lat] : e.lat !== undefined ? [e.lon, e.lat] : null);
function levelsOf(value) {
  if (!value) return null;
  const out = new Set();
  for (const part of value.split(/[;,]/)) {
    const range = part.match(/^\s*(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (range) [range[1], range[2]].forEach((x) => out.add(Number(x)));
    else if (Number.isFinite(Number(part)) && part.trim() !== "") out.add(Number(part));
  }
  return out.size > 0 ? out : null;
}
function modeOf(t) {
  if (t.tram === "yes" || t.bus === "yes") return null;
  if (t.subway === "yes" || t.station === "subway") return "U";
  if (t.light_rail === "yes" || t.station === "light_rail") return "S";
  if (t.train === "yes" || t.railway === "platform") return "R";
  return null;
}
const tracksIn = (v) => (v ? v.match(/\d+/g) ?? [] : []);
const round = ([lon, lat]) => [Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6];
/** Douglas–Peucker to about a metre: a platform's outline keeps its shape in few points. */
function simplify(line, tol = 1) {
  if (line.length <= 2) return line;
  let worst = 0;
  let at = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const d = segDist(line[i], line[0], line.at(-1));
    if (d > worst) [worst, at] = [d, i];
  }
  if (worst <= tol) return [line[0], line.at(-1)];
  return [...simplify(line.slice(0, at + 1), tol).slice(0, -1), ...simplify(line.slice(at), tol)];
}

async function overpass() {
  const path = process.argv[2];
  if (path) return JSON.parse(await readFile(path, "utf8"));
  const res = await fetch(OVERPASS, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ data: QUERY }),
  });
  if (!res.ok) throw new Error(`Overpass: HTTP ${res.status} (busy? try again later)`);
  return res.json();
}

const data = await overpass();
const seen = new Set();
const elevators = [];
const platforms = [];
const edges = [];
const stations = [];
const ways = [];
for (const e of data.elements) {
  const t = e.tags ?? {};
  if (t.railway === "platform_edge") edges.push({ ref: t.ref, lines: linesOf(e) });
  else if (t.railway === "platform" || t.public_transport === "platform") {
    const mode = modeOf(t);
    const lines = linesOf(e).filter((l) => l.length > 0);
    if (mode && lines.length > 0) platforms.push({ id: `${e.type}${e.id}`, t, mode, lines });
  } else if (t.railway === "station" || t.railway === "halt") {
    const at = centreOf(e);
    if (at && t.name) stations.push({ name: t.name, at });
  } else if (t.highway === "elevator" && !e.geometry) {
    const key = `${e.type}${e.id}`;
    const at = centreOf(e);
    if (!seen.has(key) && at) elevators.push({ key, t, at });
    seen.add(key);
  } else if (t.highway && e.geometry) ways.push({ t, lines: linesOf(e) });
}

const centre = (lines) => {
  const pts = lines.flat();
  return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
};
for (const p of platforms) {
  p.centre = centre(p.lines);
  p.level = Number.isFinite(Number(p.t.level?.split(";")[0])) && p.t.level ? Number(p.t.level.split(";")[0]) : null;
  const tracks = new Set(["ref", "local_ref", "railway:track_ref"].flatMap((k) => tracksIn(p.t[k])));
  // A platform edge on the platform's outline gives the track along it.
  for (const edge of edges) {
    const pts = edge.lines.flat();
    if (!edge.ref || pts.length === 0 || dist(pts[0], p.centre) > 500) continue;
    if (pts.filter((q) => shapeDist(q, p.lines) < 3).length >= Math.max(1, Math.floor(pts.length / 2))) tracksIn(edge.ref).forEach((x) => tracks.add(x));
  }
  p.tracks = [...tracks].sort((a, b) => a - b);
}

const pushable = (w) => {
  const level = Number((w.t.level ?? "0").split(";")[0]);
  return !NO_BIKE.has(w.t.highway) && w.t.access !== "private" && w.t.access !== "no" && (!Number.isFinite(level) || level === 0);
};
const kept = [];
for (const e of elevators) {
  const levels = levelsOf(e.t.level);
  if (levels && !levels.has(0)) continue;
  const near = platforms.filter((p) => dist(p.centre, e.at) < 600);
  const serves = near.filter((p) => shapeDist(e.at, p.lines) <= SERVES_M && (!levels || p.level === null || levels.has(p.level)));
  if (!near.some((p) => shapeDist(e.at, p.lines) <= NEAR_PLATFORM_M)) continue;
  const around = ways.filter((w) => shapeDist(e.at, w.lines) <= STREET_M);
  if (!around.some((w) => pushable(w) && shapeDist(e.at, w.lines) <= REACH_M)) continue;
  const street = around
    .filter((w) => STREETS.has(w.t.highway) && w.t.name)
    .map((w) => ({ name: w.t.name, d: shapeDist(e.at, w.lines) }))
    .sort((a, b) => a.d - b.d)[0]?.name;
  const station = stations.map((s) => ({ ...s, d: dist(s.at, e.at) })).filter((s) => s.d < 400).sort((a, b) => a.d - b.d)[0]?.name;
  kept.push({ e, serves, street, station });
}

// Platforms kept: those with an elevator serving them, numbered in the order written.
const platformIndex = new Map();
const outPlatforms = [];
for (const { serves } of kept) {
  for (const p of serves) {
    if (platformIndex.has(p.id)) continue;
    platformIndex.set(p.id, outPlatforms.length);
    outPlatforms.push(p);
  }
}
const servedBy = outPlatforms.map(() => []);
kept.forEach(({ serves }, i) => serves.forEach((p) => servedBy[platformIndex.get(p.id)].push(i)));

const out = {
  about:
    "Elevators from the street at S-Bahn, U-Bahn and regional stations in the VBB Berlin area, and the train platforms each serves. © OpenStreetMap contributors, ODbL. Built by scripts/build-elevators.mjs.",
  builtAt: data.osm3s?.timestamp_osm_base ?? new Date().toISOString(),
  // [lon, lat, level, ref, wheelchair, street, station]; null when unknown.
  elevators: kept.map(({ e, street, station }) => [
    ...round(e.at),
    e.t.level ?? null,
    e.t.ref ?? null,
    e.t.wheelchair ?? null,
    street ?? null,
    station ?? null,
  ]),
  // [mode (S, U or R), tracks ("3;5", "" when none is tagged), level, outline, elevators serving it].
  platforms: outPlatforms.map((p, i) => [
    p.mode,
    p.tracks.join(";"),
    p.level,
    p.lines.map((l) => simplify(l).map(round)),
    servedBy[i],
  ]),
};
await writeFile(new URL("../lib/server/data/elevators.json", import.meta.url), `${JSON.stringify(out)}\n`);
const byMode = Object.groupBy(outPlatforms, (p) => p.mode);
console.log(
  `${kept.length} elevators from the street (of ${elevators.length}), serving ${outPlatforms.length} platforms:`,
  Object.entries(byMode)
    .map(([m, ps]) => `${m} ${ps.length}`)
    .join(", "),
);
