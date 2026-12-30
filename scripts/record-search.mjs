// Records a search's raw Transitous answers as a regression fixture (tests/regressions/fixtures),
// through our own server code, so the test replays exactly what the app asked and got.
// Public places only: never a home, a workplace or a searched address (docs/bugs.md).
//
//   node --experimental-strip-types --no-warnings --import ./tests/resolve-ts.mjs \
//     scripts/record-search.mjs <name> '{"about":"U Krumme Lanke to TU Berlin, a weekday at 08:10",
//     "from":[52.4433,13.2413],"to":[52.5125,13.3269],"time":"2027-01-06T07:10:00.000Z"}'
//
// Add "bikeOnly": true for a Bike only search, and "brouter": true to ask brouter.de for the way
// round the cobblestones the app would ask for, kept as answers.brouter. One search costs up to 4
// Transitous calls, and 2 to brouter.de with "brouter".
import "../tests/server-loader.mjs";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const { plan, RAIL_MODES } = await import("../lib/server/transitous.ts");
const { bikeRoute } = await import("../lib/server/brouter.ts");
const { legToAvoid } = await import("../lib/fewer-cobbles.ts");
const { rankInMode } = await import("../lib/elevator-mode.ts");

const [name, json] = process.argv.slice(2);
if (!name || !json || !/^[a-z0-9-]+$/.test(name)) {
  console.error("usage: record-search.mjs <name-in-kebab-case> '<case json>'");
  process.exit(2);
}
const c = JSON.parse(json);
const kindOf = (url) => {
  const p = new URL(url).searchParams;
  if (p.get("transitModes") === RAIL_MODES) return "rail";
  if (p.get("requireBikeTransport") === "false") return "unflagged";
  return p.get("maxPreTransitTime") === "300" ? "least" : "main";
};
const answers = {};
const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const res = await real(input, init);
  const url = String(input);
  if (url.includes("transitous.org")) answers[kindOf(url)] = await res.clone().json();
  if (url.startsWith("https://brouter.de/brouter?") && res.ok) answers.brouter = await res.clone().json();
  return res;
};
const request = {
  from: { lat: c.from[0], lon: c.from[1] },
  to: { lat: c.to[0], lon: c.to[1] },
  time: c.time,
  ...(c.bikeOnly ? { bikeOnly: true } : { profiles: true }),
  speedKmh: 13.3,
};
const res = await plan(request);
if (c.brouter) {
  const cards = c.bikeOnly ? res.itineraries : rankInMode(res, false, "any");
  const avoid = legToAvoid(cards, { bikeOnly: !!c.bikeOnly });
  if (avoid) await bikeRoute(cards[avoid.index].legs[avoid.legIndex].from, cards[avoid.index].legs[avoid.legIndex].to);
  if (!answers.brouter) console.warn("no way round recorded: none asked, or brouter.de didn't answer");
}
const file = new URL(`../tests/regressions/fixtures/${name}.json.gz`, import.meta.url);
writeFileSync(file, gzipSync(JSON.stringify({ about: c.about, request, answers }), { level: 9 }));
console.log(`${name}: ${Object.keys(answers).join(", ")}; ${res.itineraries.length} options`);
