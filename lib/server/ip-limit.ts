// A limit per IP and UTC day, counted in this server's memory only: no IP is ever stored. One per
// route; a new day starts every count again (as lib/server/push.ts).

import { isIP } from "node:net";

/** Memory ceiling, not an eviction policy: a full map cannot reset a used quota. */
export const MAX_IP_COUNTERS = 10_000;

/** The eight hextets of a canonical IPv6 address ("2001:db8::1"), "::" filled with zeros. */
function expanded(host: string): string[] {
  const [head, tail] = host.split("::");
  const left = head ? head.split(":") : [];
  const right = tail === undefined ? [] : tail ? tail.split(":") : [];
  return [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
}

/** The phone's IP as Vercel passes it: the first in x-forwarded-for. */
export function ipOf(request: Request): string {
  const raw = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "";
  const kind = isIP(raw);
  if (kind === 4) return raw;
  if (kind === 6 && !raw.includes("%")) {
    const host = new URL(`http://[${raw}]/`).hostname.slice(1, -1);
    // IPv4-mapped IPv6 and its plain IPv4 address belong to the same counter.
    const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(host);
    if (mapped) {
      const a = parseInt(mapped[1], 16), b = parseInt(mapped[2], 16);
      return [a >> 8, a & 255, b >> 8, b & 255].join(".");
    }
    // One counter per /64 network: a phone's private IPv6 address changes often, and one /64 holds
    // more addresses than the map has room for. Its first four hextets, as a household behind one
    // IPv4 router shares one.
    return `${expanded(host).slice(0, 4).join(":")}::/64`;
  }
  return "unknown";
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
      if (!counts.has(ip) && counts.size >= MAX_IP_COUNTERS) return false;
      const used = counts.get(ip) ?? 0;
      if (used >= perDay) return false;
      counts.set(ip, used + 1);
      return true;
    },
  };
}

/** A small JSON object from the request, or null: too long, not JSON, or not an object. */
export async function jsonObject(request: Request, maxChars: number): Promise<Record<string, unknown> | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  try {
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      text += done ? decoder.decode() : decoder.decode(value, { stream: true });
      if (text.length > maxChars) {
        // Do not wait for an untrusted sender to finish or acknowledge cancellation.
        void reader.cancel().catch(() => {});
        return null;
      }
      if (done) break;
    }
    const body: unknown = JSON.parse(text);
    return typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
