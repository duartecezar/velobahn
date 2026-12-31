// The Start's usage counts from the phone (v0.8.0, lib/usage-counts.ts): sent once per Start, and
// only when the rider has switched "Send anonymous usage counts" on and the app has its database.
// Nothing waits on it, nothing is kept here, and a failure is lost.

import type { Itinerary } from "./contract";
import { usageCountsOn, type Settings } from "./settings";
import { syncOffered } from "./sync-auth";
import { startCounts } from "./usage-counts";

/** Whether this Start sends anything: the switch on, and a server to count. */
export function sendsStartCounts(settings: Settings, offered = syncOffered): boolean {
  return offered && usageCountsOn(settings);
}

/** One Start counted: the route's profile, the bike, the elevator mode and its stations' names. */
export function sendStartCounts(it: Itinerary, settings: Settings, offered = syncOffered): void {
  if (!sendsStartCounts(settings, offered)) return;
  try {
    const body = JSON.stringify(startCounts(it, settings));
    // Survives the page closing; falls back to a plain request where there is none.
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function" && navigator.sendBeacon("/api/count", new Blob([body], { type: "application/json" }))) return;
    void fetch("/api/count", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  } catch {
    // Lost; the trip doesn't depend on it.
  }
}
