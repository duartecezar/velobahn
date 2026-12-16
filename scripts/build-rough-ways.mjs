// Builds lib/server/data/rough-ways.json: the OpenStreetMap ids of the rough ways in Berlin, by the
// rule of lib/rough-ways.ts (unpaved or grade 3–5 tracks and paths that bikes aren't let on and
// aren't tagged smooth). © OpenStreetMap contributors, ODbL. The server adds up the rough metres of
// each bike leg from it (lib/server/rough-ways.ts).
//
// Run by hand now and then; the app itself never calls Overpass. It reads the rule from TypeScript:
//   node --experimental-strip-types scripts/build-rough-ways.mjs            # one Overpass request
//   node --experimental-strip-types scripts/build-rough-ways.mjs saved.json # reuse a saved response

import { readFile, writeFile } from "node:fs/promises";
import { isRough, ROUGH_HIGHWAYS } from "../lib/rough-ways.ts";

const OVERPASS = "https://overpass-api.de/api/interpreter";
const USER_AGENT = "Velobahn (contact: hello@velobahn.app)";
// Berlin and its edges, as for the cobblestones.
const BBOX = "52.33,13.08,52.68,13.77";
const HIGHWAYS = `^(${ROUGH_HIGHWAYS.join("|")})$`;
const QUERY = `[out:json][timeout:180][bbox:${BBOX}];
(way["highway"~"${HIGHWAYS}"]["surface"];way["highway"~"${HIGHWAYS}"]["tracktype"];);
out ids tags;`;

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
  .filter((w) => w.type === "way" && isRough(w.tags))
  .map((w) => w.id)
  .sort((a, b) => a - b);
// Stored as gaps between sorted ids, as the cobblestones are.
const gaps = ids.map((id, i) => id - (ids[i - 1] ?? 0));
const out = {
  about: "OpenStreetMap ways in Berlin that are rough for a bike: unpaved or grade 3-5 tracks, paths and bridleways that bikes aren't let on and aren't tagged smooth. © OpenStreetMap contributors, ODbL. Built by scripts/build-rough-ways.mjs.",
  builtAt: data.osm3s?.timestamp_osm_base ?? new Date().toISOString(),
  count: ids.length,
  gaps,
};
await writeFile(new URL("../lib/server/data/rough-ways.json", import.meta.url), `${JSON.stringify(out)}\n`);
console.log(`${ids.length} rough ways (of ${data.elements.length} tracks, paths and bridleways with a surface or grade)`);
