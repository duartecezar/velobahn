// A limit per IP and UTC day, counted in this server's memory only: no IP is ever stored. One per
// route; a new day starts every count again (as lib/server/push.ts).

/** The phone's IP as Vercel passes it: the first in x-forwarded-for. */
export function ipOf(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/** take(request): true and counted while the IP has some of the day's left; false after. */
export function ipLimit(perDay: number, now: () => number = Date.now) {
  let day = "";
  const counts = new Map<string, number>();
  return {
    take(request: Request): boolean {
      const today = new Date(now()).toISOString().slice(0, 10);
      if (today !== day) {
        day = today;
        counts.clear();
      }
      const ip = ipOf(request);
      const used = counts.get(ip) ?? 0;
      if (used >= perDay) return false;
      counts.set(ip, used + 1);
      return true;
    },
  };
}

/** A small JSON object from the request, or null: too long, not JSON, or not an object. */
export async function jsonObject(request: Request, maxChars: number): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (text.length > maxChars) return null;
    const body: unknown = JSON.parse(text);
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
