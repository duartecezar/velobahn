import { pushNotConfigured } from "@/lib/server/push";
import { pushServer } from "@/lib/server/supabase";

// Each morning at 07:00 UTC (vercel.json), with the cron's secret: the phones whose bike ticket
// ends tomorrow or today are told (lib/server/push.ts).

export async function GET(request: Request): Promise<Response> {
  const server = await pushServer();
  return server ? server.cron.GET(request) : pushNotConfigured();
}
