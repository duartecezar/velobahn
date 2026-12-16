// Builds lib/server/data/no-cobbles-profile.ts: BRouter's own "trekking" profile (MIT,
// github.com/abrensch/brouter) with cobbled streets made much costlier, unless a bike lane or
// track runs along them. Our server uploads it to brouter.de, which keeps it under an id, and
// asks for routes with it (lib/server/brouter.ts).
//
// Run by hand:
//   node scripts/build-brouter-profile.mjs                      # from scripts/trekking.brf
//   node scripts/build-brouter-profile.mjs other.brf            # another saved copy
//   node scripts/build-brouter-profile.mjs --github             # BRouter's current one, from GitHub
// scripts/trekking.brf is the trekking profile our profile was first built from. BRouter's current
// one has dropped unpavedPenalty (December 2026), so it no longer builds without changing this file.

import { readFile, writeFile } from "node:fs/promises";

const SOURCE = "https://raw.githubusercontent.com/abrensch/brouter/master/misc/profiles2/trekking.brf";
// BRouter's lookup table knows only these two of the four values our data file counts
// (unhewn_cobblestone and cobblestone:flattened, about 2% of Berlin's cobbled ways, aren't in it).
const COBBLED = "sett|cobblestone";
/** Added to the cost of a metre on cobblestones: a residential street costs 1.1, a cobbled one 3.6. */
const PENALTY = 2.5;
/**
 * BRouter's own multiplier for unpaved tracks and paths (1.0 in trekking.brf), doubled for rough
 * ways (lib/rough-ways.ts, 2026-12-16): a grade 3 dirt track costs 4.5 instead of 3.0.
 */
const UNPAVED_PENALTY = "2.0";

async function source() {
  const path = process.argv[2];
  if (path !== "--github") return readFile(path ?? new URL("trekking.brf", import.meta.url), "utf8");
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
profile = replaceOnce(profile, "assign unpavedPenalty = 1.0 ", `assign unpavedPenalty = ${UNPAVED_PENALTY} `);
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
# for cobblestones and a doubled unpavedPenalty. Built by scripts/build-brouter-profile.mjs.
${profile}`;

const out = `// Built by scripts/build-brouter-profile.mjs from BRouter's trekking profile (MIT License,
// github.com/abrensch/brouter): the same, with cobbled streets much costlier and rough tracks
// costlier. Don't edit by hand.

export const NO_COBBLES_PROFILE = ${JSON.stringify(profile)};
`;
await writeFile(new URL("../lib/server/data/no-cobbles-profile.ts", import.meta.url), out);
console.log(`${profile.length} characters`);
