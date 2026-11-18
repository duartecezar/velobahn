import "server-only";

import { cobbledMetres, idsFromGaps } from "@/lib/cobblestones";
import data from "@/lib/server/data/cobblestones.json";

// About 22,000 ids, read once per server instance.
const COBBLED = new Set(idsFromGaps(data.gaps));

/** Metres of a MOTIS bike leg on cobbled Berlin streets, from the ways its steps follow. */
export function legCobblesM(steps: unknown): number {
  return Math.round(cobbledMetres(steps, (id) => COBBLED.has(id)));
}
