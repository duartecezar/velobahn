import { notConfigured } from "@/lib/server/sync";
import { syncServer } from "@/lib/server/supabase";

// Delete my account: the copy on our server and the sign-in. The data on the phone stays.
export async function DELETE(request: Request) {
  const routes = await syncServer();
  return routes ? routes.DELETE(request) : notConfigured();
}
