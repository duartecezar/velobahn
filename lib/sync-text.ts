// What the "Account & sync" group says (components/SyncSettings.tsx, v0.6).

import { berlinDate, dayText } from "./bike-ticket";
import { formatClock } from "./format";
import type { AuthError, PauseReason, SyncStatus } from "./sync-client";

export const AUTH_TEXT: Record<AuthError, string> = {
  "wrong-code": "This code doesn't work. Check it, or send a new code.",
  offline: "No connection. Try again when you're online.",
  wait: "Wait a minute, then send a new code.",
  failed: "Something went wrong. Try again.",
};

export const PAUSED_TEXT: Record<PauseReason, string> = {
  offline: "Sync paused: no connection",
  newer: "Sync paused: reload this page to update Velobahn.",
  "too-big": "Sync paused: your data is over 5 MB.",
  "wrong-key": "Sync paused: sign out, then turn on sync again.",
};

export const WRONG_KEY_TEXT = "This key doesn't unlock your data. Check it and try again.";
export const PRIVACY_TEXT = "Stored: your email and a locked copy of your data, in Frankfurt (EU). Delete your account to remove both.";

/** "Synced · 14:05" today, "Synced · Fri 18 Dec" before; "Syncing…"; "Sync paused: …". */
export function statusText(status: SyncStatus, nowMs: number): string {
  if (status.kind === "synced") {
    const day = berlinDate(status.at);
    return `Synced · ${day === berlinDate(nowMs) ? formatClock(new Date(status.at).toISOString()) : dayText(day)}`;
  }
  if (status.kind === "paused") return PAUSED_TEXT[status.reason];
  return "Syncing…";
}
