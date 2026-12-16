import "server-only";

import { cobbledMetres, idsFromGaps } from "@/lib/cobblestones";
import data from "@/lib/server/data/rough-ways.json";

// The rough ways of lib/rough-ways.ts in Berlin, read once per server instance.
const ROUGH = new Set(idsFromGaps(data.gaps));

/** Metres of a MOTIS bike leg on rough Berlin ways, from the ways its steps follow. */
export function legRoughM(steps: unknown): number {
  return Math.round(cobbledMetres(steps, (id) => ROUGH.has(id)));
}
