// Builds lib/server/data/no-cobbles-profile.ts: BRouter's own "trekking" profile (MIT,
// github.com/abrensch/brouter) with cobbled streets made much costlier, unless a bike lane or
// track runs along them. Our server uploads it to brouter.de, which keeps it under an id, and
// asks for routes with it (lib/server/brouter.ts).
//
// Run by hand when BRouter's profile changes:
//   node scripts/build-brouter-profile.mjs               # one request to GitHub
//   node scripts/build-brouter-profile.mjs trekking.brf  # a saved copy

import { readFile, writeFile } from "node:fs/promises";

const SOURCE = "https://raw.githubusercontent.com/abrensch/brouter/master/misc/profiles2/trekking.brf";
// BRouter's lookup table knows only these two of the four values our data file counts
// (unhewn_cobblestone and cobblestone:flattened, about 2% of Berlin's cobbled ways, aren't in it).
const COBBLED = "sett|cobblestone";
/** Added to the cost of a metre on cobblestones: a residential street costs 1.1, a cobbled one 3.6. */
const PENALTY = 2.5;

async function source() {
  const path = process.argv[2];
  if (path) return readFile(path, "utf8");
  const res = await fetch(SOURCE);
  if (!res.ok) throw new Error(`GitHub: HTTP ${res.status}`);
  return res.text();
}

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) throw new Error(`Not found once in trekking.brf: ${from.trim()}`);
  return text.replace(from, to);
}

let profile = await source();
profile = replaceOnce(profile, "assign costfactor\n", "assign basecostfactor\n");
profile = replaceOnce(
  profile,
  "assign unpavedPenalty",
  `assign cobblestonePenalty = ${PENALTY} # %cobblestonePenalty% | Added to the cost factor on cobbled ways without a bike lane | number\nassign unpavedPenalty`,
);
profile = replaceOnce(
  profile,
  "\n# way priorities used for voice hint generation",
  `
# Cobblestones (bike-project): much costlier, unless a bike lane or track runs along the street.
assign iscobbled = surface=${COBBLED}
assign costfactor = if ( and iscobbled not hascycleway ) then add basecostfactor cobblestonePenalty else basecostfactor

# way priorities used for voice hint generation`,
);
profile = `# bike-project: BRouter's trekking profile (MIT License, github.com/abrensch/brouter) with a cost
# for cobblestones. Built by scripts/build-brouter-profile.mjs.
${profile}`;

const out = `// Built by scripts/build-brouter-profile.mjs from BRouter's trekking profile (MIT License,
// github.com/abrensch/brouter): the same, with cobbled streets much costlier. Don't edit by hand.

export const NO_COBBLES_PROFILE = ${JSON.stringify(profile)};
`;
await writeFile(new URL("../lib/server/data/no-cobbles-profile.ts", import.meta.url), out);
console.log(`${profile.length} characters`);
