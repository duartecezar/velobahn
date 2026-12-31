import { countsNotConfigured } from "@/lib/server/usage";
import { countsServer } from "@/lib/server/supabase";

// The Start's usage counts (v0.8.0), sent only with "Send anonymous usage counts" on
// (lib/server/usage.ts): totals per day, no IP.

export async function POST(request: Request): Promise<Response> {
  const server = await countsServer();
  return server ? server.POST(request) : countsNotConfigured();
}
