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
//
// v0.5.0: every S-Bahn, U-Bahn and regional platform is written, with how a bike gets there
// (lib/elevators.ts, PlatformAccess): by elevator from the street, step-free (street level, or
// wheelchair=yes with no elevator: a ramp), stairs only (wheelchair=no, or a level other than the
// street's with nothing serving it), or unknown (neither level nor wheelchair tagged). Two kinds of
// obvious misses are counted as served: an elevator from the street within 40 m whose level tag is
// off by the station's own convention (tagged -1;0 at a platform tagged -2) and that serves no
// platform at its own levels; and elevators chained through a mezzanine within the station. The
// levels each platform reaches by elevator are kept, for changes of train (cross-level transfers).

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
/** One station's elevators, for chains through a mezzanine: this close to the platform. */
const STATION_POOL_M = 150;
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
// Every elevator near a platform, with its levels (null: none tagged, taken as the street and the platform's).
const all = elevators.map((e) => ({ ...e, levels: levelsOf(e.t.level) }));
const reachesStreet = (e) => !e.levels || e.levels.has(0);
const atLevel = (e, level) => !e.levels || level === null || e.levels.has(level);

const kept = [];
const keptIndex = new Map();
for (const e of all) {
  if (!reachesStreet(e)) continue;
  const near = platforms.filter((p) => dist(p.centre, e.at) < 600);
  if (!near.some((p) => shapeDist(e.at, p.lines) <= NEAR_PLATFORM_M)) continue;
  const around = ways.filter((w) => shapeDist(e.at, w.lines) <= STREET_M);
  if (!around.some((w) => pushable(w) && shapeDist(e.at, w.lines) <= REACH_M)) continue;
  const street = around
    .filter((w) => STREETS.has(w.t.highway) && w.t.name)
    .map((w) => ({ name: w.t.name, d: shapeDist(e.at, w.lines) }))
    .sort((a, b) => a.d - b.d)[0]?.name;
  const station = stations.map((s) => ({ ...s, d: dist(s.at, e.at) })).filter((s) => s.d < 400).sort((a, b) => a.d - b.d)[0]?.name;
  keptIndex.set(e, kept.length);
  kept.push({ e, street, station });
}

/** Whether an elevator serves some platform at one of its own levels within SERVES_M. */
const servesByLevel = (e) => platforms.some((p) => dist(p.centre, e.at) < 600 && shapeDist(e.at, p.lines) <= SERVES_M && atLevel(e, p.level));

for (const p of platforms) {
  const pool = all.filter((e) => dist(p.centre, e.at) < 600 && shapeDist(e.at, p.lines) <= STATION_POOL_M);
  const close = pool.filter((e) => shapeDist(e.at, p.lines) <= SERVES_M);
  // At the platform's level; or from the street, its level tag off, serving no platform at its own levels.
  const direct = close.filter((e) => atLevel(e, p.level) || (reachesStreet(e) && !servesByLevel(e)));
  // Served only thanks to the obvious-miss rules: a level tag off, or a chain.
  const byLevel = close.filter((e) => atLevel(e, p.level) && reachesStreet(e));
  // The levels reached from the platform by elevator, chained through the station.
  const reach = new Set(p.level === null ? [] : [p.level]);
  const used = new Set();
  const take = (e) => {
    used.add(e);
    if (e.levels) e.levels.forEach((l) => reach.add(l));
    else reach.add(0);
  };
  direct.forEach(take);
  for (let grew = direct.length > 0; grew; ) {
    grew = false;
    for (const e of pool) {
      if (used.has(e) || !e.levels || ![...e.levels].some((l) => reach.has(l))) continue;
      take(e);
      grew = true;
    }
  }
  p.reach = [...reach].sort((a, b) => a - b);
  p.gained = byLevel.length === 0 && used.size > 0 && reach.has(0);
  // The street elevators that take a bike there: those used, reaching the street.
  p.servedBy = [...used].filter((e) => keptIndex.has(e) && reachesStreet(e)).map((e) => keptIndex.get(e));
  const wheelchair = p.t.wheelchair;
  p.access =
    used.size > 0 && reach.has(0)
      ? "E"
      : p.level === 0 || wheelchair === "yes"
        ? "F"
        : wheelchair === "no" || (p.level !== null && p.level !== 0)
          ? "N"
          : "?";
}

const out = {
  about:
    "Elevators from the street at S-Bahn, U-Bahn and regional stations in the VBB Berlin area, and every train platform with how a bike gets there. © OpenStreetMap contributors, ODbL. Built by scripts/build-elevators.mjs.",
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
  // [mode (S, U or R), tracks ("3;5", "" when none is tagged), level, outline, street elevators serving it,
  //  access (E elevator, F step-free, N stairs only, ? unknown), levels reached by elevator].
  platforms: platforms.map((p) => [p.mode, p.tracks.join(";"), p.level, p.lines.map((l) => simplify(l).map(round)), p.servedBy, p.access, p.reach]),
};
await writeFile(new URL("../lib/server/data/elevators.json", import.meta.url), `${JSON.stringify(out)}\n`);
console.log(`${kept.length} elevators from the street (of ${elevators.length}); ${platforms.length} platforms:`);
for (const mode of ["S", "U", "R"]) {
  const ps = platforms.filter((p) => p.mode === mode);
  const count = (a) => ps.filter((p) => p.access === a).length;
  console.log(`  ${mode} ${ps.length}: elevator ${count("E")} (of them by a level tag off or a chain: ${ps.filter((p) => p.gained).length}), step-free ${count("F")}, stairs ${count("N")}, unknown ${count("?")}`);
}
