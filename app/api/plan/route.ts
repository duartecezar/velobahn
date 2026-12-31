import { planGet } from "@/lib/server/plan-route";
import { countsStore } from "@/lib/server/supabase";
import { countLater } from "@/lib/server/usage";

// The route search (lib/server/plan-route.ts). Counted once answered (v0.8.0, lib/usage-counts.ts):
// a search, one that found nothing, one that failed; nothing about the search itself.

export async function GET(request: Request) {
  return planGet(request, (names) => countLater(countsStore, names));
}
