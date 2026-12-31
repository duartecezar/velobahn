import { reportNotConfigured } from "@/lib/server/report";
import { reportServer } from "@/lib/server/supabase";

// "Report a problem" (v0.8.0): a report kept for 180 days, without the IP (lib/server/report.ts).

export async function POST(request: Request): Promise<Response> {
  const server = await reportServer();
  return server ? server.POST(request) : reportNotConfigured();
}
