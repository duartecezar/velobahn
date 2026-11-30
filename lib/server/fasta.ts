import "server-only";

import { fastaSource } from "@/lib/fasta";
import { USER_AGENT } from "@/lib/server/app";
import { elevatorData } from "@/lib/server/elevators";

// DB FaSta for our server (lib/fasta.ts): the keys from the environment, set on Vercel only. Without
// them (on a laptop, maybe a preview) there is no status and nothing is asked.

export const fasta = fastaSource({
  keys: () => ({ clientId: process.env.DB_CLIENT_ID, apiKey: process.env.DB_API_KEY }),
  data: elevatorData,
  userAgent: USER_AGENT,
  log: (line) => console.info(line),
});

/** The elevators' states now, or null: no keys, over the day's limit, or FaSta failing. */
export async function elevatorStates() {
  return (await fasta.snapshot())?.states ?? null;
}
