import { notConfigured } from "@/lib/server/sync";
import { syncServer } from "@/lib/server/supabase";

// The locked copy for sync (lib/server/sync.ts): fetched, and put with the version it was merged from.
export async function GET(request: Request) {
  const routes = await syncServer();
  return routes ? routes.GET(request) : notConfigured();
}

export async function PUT(request: Request) {
  const routes = await syncServer();
  return routes ? routes.PUT(request) : notConfigured();
}
