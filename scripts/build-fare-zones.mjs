// Builds lib/server/data/fare-zones.json: the VBB stations of Berlin and Brandenburg with their
// fare zone for a bike ticket (docs/decisions.md P7): Berlin AB, zone C, or beyond. The server
// tells each route the farthest zone its trains reach (lib/server/fare-zones.ts); the app warns
// about the bike ticket from it.
//
// Two open datasets, both ISC-licensed, by Jannis R (derhuerst):
// - vbb-stations: every VBB station with its DHID and position, from the VBB's own GTFS (current);
// - vbb-fare-zones: the old station IDs of zones A, B and C, built from vbb-stations 6 (2020).
// Berlin's stations (DHID de:11000:…) are AB whatever the list says. A station vbb-stations 6
// already had, in none of the lists, is beyond C. One opened since (BER, for instance) takes the
// zone of the nearest station the list knew, within 3 km, else beyond. A/B itself doesn't matter
// for a bike ticket and isn't kept apart.
//
// Run by hand now and then; the app itself never fetches them:
//   node scripts/build-fare-zones.mjs

import { writeFile } from "node:fs/promises";

const STATIONS = "https://cdn.jsdelivr.net/npm/vbb-stations@9.6.0/data.json";
/** The stations the zone lists were built from. */
const STATIONS_THEN = "https://cdn.jsdelivr.net/npm/vbb-stations@6.11.0/data.json";
/** A station opened since takes the zone of a station known then this close. */
const NEW_STATION_M = 3000;
const ZONES = (z) => `https://cdn.jsdelivr.net/npm/vbb-fare-zones@1.4.2/${z}.json`;
/** Berlin, Brandenburg and a margin: the trains the app plans with. */
const AREA = { south: 51.2, north: 53.7, west: 11.1, east: 14.9 };

async function json(url) {
  const res = await fetch(url, { headers: { "User-Agent": "bike-project (contact: duartecezar51@gmail.com)" } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

const [stations, then, a, b, c] = await Promise.all([json(STATIONS), json(STATIONS_THEN), json(ZONES("a")), json(ZONES("b")), json(ZONES("c"))]);
const ab = new Set([...a, ...b]);
const zoneC = new Set(c);
const listed = (id) => (ab.has(id) ? 0 : zoneC.has(id) ? 1 : 2);
const knownThen = new Map(then.map(([id, , , lat, lon]) => [id, { lat, lon, zone: listed(id) }]));
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
const dist = (p, q) => Math.hypot(rad(q.lon - p.lon) * Math.cos(rad((p.lat + q.lat) / 2)), rad(q.lat - p.lat)) * R;
/** The zone of the nearest station known in 2020, within 3 km; beyond otherwise. */
function nearestThen(at) {
  let best = { d: NEW_STATION_M, zone: 2 };
  for (const s of knownThen.values()) {
    if (Math.abs(s.lat - at.lat) > 0.03) continue;
    const d = dist(at, s);
    if (d < best.d) best = { d, zone: s.zone };
  }
  return best.zone;
}
/** "de:12072:900245025" → "900000245025", the IDs vbb-fare-zones uses. */
const oldId = (dhid) => {
  const n = dhid.split(":")[2] ?? "";
  return /^900\d{6}$/.test(n) ? `900000${n.slice(3)}` : null;
};

const rows = [];
const counts = [0, 0, 0];
// The stops of one station sit close together: one point per zone and ~100 m cell is enough.
const cells = new Set();
for (const [dhid, , , lat, lon] of stations) {
  if (lat < AREA.south || lat > AREA.north || lon < AREA.west || lon > AREA.east) continue;
  const id = oldId(dhid);
  // 0: Berlin AB; 1: zone C; 2: beyond Berlin ABC.
  const zone = dhid.startsWith("de:11000:") ? 0 : id && knownThen.has(id) ? listed(id) : nearestThen({ lat, lon });
  const cell = `${lon.toFixed(3)},${lat.toFixed(3)},${zone}`;
  if (cells.has(cell)) continue;
  cells.add(cell);
  counts[zone]++;
  rows.push([Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5, zone]);
}
rows.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
const out = {
  about:
    "VBB stations with their fare zone for a bike ticket: [lon, lat, zone], 0 Berlin AB, 1 zone C, 2 beyond. From vbb-stations 9.6.0 and 6.11.0 and vbb-fare-zones 1.4.2 (ISC, derhuerst). Built by scripts/build-fare-zones.mjs.",
  builtAt: new Date().toISOString(),
  stations: rows,
};
await writeFile(new URL("../lib/server/data/fare-zones.json", import.meta.url), `${JSON.stringify(out)}\n`);
console.log(`${rows.length} stations: ${counts[0]} Berlin AB, ${counts[1]} zone C, ${counts[2]} beyond`);
