"use client";

import { useEffect, useState } from "react";
import { ticketPush } from "@/lib/ticket-push";

// Settings → My bike ticket (v0.6): "Notify me the day before and on the last day", once the
// ticket has an end date (lib/ticket-push.ts). Shown only where it can work, or on an iPhone in the
// browser, to say how. A switch (D7, v0.9.1): permission is asked only when it is turned on; while
// that runs it can't be tapped again and says so once; a failure says so instead of switching back
// off in silence.

const WHY_TEXT = {
  "not-installed": "To get notifications on iPhone, add Velobahn to your Home Screen: tap Share, then Add to Home Screen.",
  denied: "Notifications are off for Velobahn. Turn them on in your phone's Settings → Notifications.",
  failed: "Couldn't turn on notifications. Check your connection and try again.",
} as const;

export const UPDATING_TEXT = "Updating notifications\u2026";

export function TicketPush({ ticketTo }: { ticketTo: string }) {
  const push = ticketPush();
  const [offered, setOffered] = useState(false);
  const [on, setOn] = useState(() => push?.isOn() ?? false);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<keyof typeof WHY_TEXT | null>(null);

  useEffect(() => {
    let live = true;
    void push?.offered().then((yes) => {
      if (live) setOffered(yes);
    });
    return () => {
      live = false;
    };
  }, [push]);

  if (!push || !offered) return null;

  async function change(next: boolean) {
    setWhy(null);
    setBusy(true);
    try {
      if (next) {
        const result = await push!.turnOn(ticketTo).catch(() => ({ ok: false as const, why: "failed" as const }));
        setOn(result.ok);
        if (!result.ok) setWhy(result.why);
      } else {
        await push!.turnOff();
        setOn(false);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <label className="settings-toggle ticket-push">
        <span>Notify me the day before and on the last day</span>
        <input
          type="checkbox"
          role="switch"
          checked={on}
          disabled={busy}
          aria-describedby={why ? "ticket-push-why" : undefined}
          onChange={(e) => change(e.target.checked)}
        />
      </label>
      <p className="sr-only" role="status">
        {busy ? UPDATING_TEXT : ""}
      </p>
      {why && (
        <p id="ticket-push-why" className="settings-note" role="alert">
          {WHY_TEXT[why]}
        </p>
      )}
    </>
  );
}
