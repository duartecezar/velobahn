"use client";

import { useState } from "react";
import { endedText, endsOnText, renewedFromToday, ticketStatus, withoutTicket } from "@/lib/bike-ticket";
import type { Settings } from "@/lib/settings";

/**
 * The bike ticket's reminder above the planner (owner, 2026-12-03), with the ticket's dates set in
 * Settings: from 3 days before its last day, then once it has ended, with "Yes, from today" (a month
 * more) and "Not now" (no ticket). Closed, it stays away until the app opens again.
 */
export function TicketReminder({ settings, nowMs, onChange }: { settings: Settings; nowMs: number; onChange: (next: Settings) => void }) {
  const status = ticketStatus(settings, nowMs);
  const [closed, setClosed] = useState<string | null>(null);
  if (status.kind !== "ending" && status.kind !== "ended") return null;
  const key = `${status.kind}:${status.to}`;
  if (closed === key) return null;
  const close = (
    <button type="button" className="note-close" aria-label="Close ticket reminder" onClick={() => setClosed(key)}>
      ×
    </button>
  );
  if (status.kind === "ending") {
    return (
      <p className="moved-note" role="status">
        <span>{endsOnText(status.to)}</span>
        {close}
      </p>
    );
  }
  return (
    <div className="moved-note ticket-reminder" role="status">
      <div>
        <span>{endedText(status.to)}</span>
        <div className="ticket-reminder-actions">
          <button type="button" className="pill" onClick={() => onChange(renewedFromToday(settings, nowMs))}>
            Yes, from today
          </button>
          <button type="button" className="pill" onClick={() => onChange(withoutTicket(settings))}>
            Not now
          </button>
        </div>
      </div>
      {close}
    </div>
  );
}
