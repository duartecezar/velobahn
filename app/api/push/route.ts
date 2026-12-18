import { pushNotConfigured } from "@/lib/server/push";
import { pushServer } from "@/lib/server/supabase";

// The bike ticket's notifications (v0.6): the public key to subscribe with, and a phone's push
// address with its ticket's end date (lib/server/push.ts).

export async function GET(): Promise<Response> {
  const server = await pushServer();
  return server ? server.routes.GET() : pushNotConfigured();
}

export async function PUT(request: Request): Promise<Response> {
  const server = await pushServer();
  return server ? server.routes.PUT(request) : pushNotConfigured();
}

export async function DELETE(request: Request): Promise<Response> {
  const server = await pushServer();
  return server ? server.routes.DELETE(request) : pushNotConfigured();
}
