// Builds lib/server/data/cobblestones.json: the OpenStreetMap ids of the ways in Berlin a bike
// may ride on whose surface is cobblestones (© OpenStreetMap contributors, ODbL). The server
// adds up the cobbled metres of each bike leg from it (lib/server/cobblestones.ts).
//
// Run by hand now and then; the app itself never calls Overpass:
//   node scripts/build-cobblestones.mjs            # one Overpass request
//   node scripts/build-cobblestones.mjs saved.json # reuse a saved response

import { readFile, writeFile } from "node:fs/promises";

const OVERPASS = "https://overpass-api.de/api/interpreter";
const USER_AGENT = "bike-project (contact: duartecezar51@gmail.com)";
// Berlin and its edges.
const BBOX = "52.33,13.08,52.68,13.77";
// Setts (Kopfsteinpflaster), old cobblestones and unhewn ones. Paving stones (concrete
// pavers) are smooth enough to ride and are left out.
const COBBLED = ["sett", "cobblestone", "unhewn_cobblestone", "cobblestone:flattened"];
const QUERY = `[out:json][timeout:180][bbox:${BBOX}];
way["highway"]["surface"~"^(${COBBLED.join("|")})$"];
out ids tags;`;

// Ways bikes don't ride on, by the bike router's own rules (footways and steps are pushed).
const NOT_RIDDEN = new Set(["footway", "steps", "pedestrian", "corridor", "platform", "elevator"]);
// A street with a bike lane or track tagged on it: the rider is on the lane, not on the setts.
const LANE = /^(lane|track|separate|opposite_lane|opposite_track|shared_busway)$/;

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
const ids = data.elements
  .filter((w) => w.type === "way" && !NOT_RIDDEN.has(w.tags.highway))
  .filter((w) => !Object.entries(w.tags).some(([k, v]) => k.startsWith("cycleway") && !k.includes("surface") && LANE.test(v)))
  .map((w) => w.id)
  .sort((a, b) => a - b);
// Stored as gaps between sorted ids: about half the size of the ids themselves.
const gaps = ids.map((id, i) => id - (ids[i - 1] ?? 0));
const out = {
  about: "OpenStreetMap ways in Berlin with a cobbled surface (sett, cobblestone, unhewn_cobblestone, cobblestone:flattened) that bikes ride on. © OpenStreetMap contributors, ODbL. Built by scripts/build-cobblestones.mjs.",
  builtAt: data.osm3s?.timestamp_osm_base ?? new Date().toISOString(),
  count: ids.length,
  gaps,
};
await writeFile(new URL("../lib/server/data/cobblestones.json", import.meta.url), `${JSON.stringify(out)}\n`);
console.log(`${ids.length} cobbled ways (of ${data.elements.length} with that surface)`);
