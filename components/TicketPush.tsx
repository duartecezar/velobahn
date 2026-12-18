"use client";

import { useEffect, useState } from "react";
import { ticketPush } from "@/lib/ticket-push";

// Settings → My bike ticket (v0.6): "Notify me the day before and on the last day", once the
// ticket has an end date (lib/ticket-push.ts). Shown only where it can work, or on an iPhone in the
// browser, to say how.

const WHY_TEXT = {
  "not-installed": "To get notifications on iPhone, add Velobahn to your Home Screen: tap Share, then Add to Home Screen.",
  denied: "Notifications are off for Velobahn. Turn them on in your phone's Settings → Notifications.",
} as const;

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
        const result = await push!.turnOn(ticketTo);
        setOn(result.ok);
        if (!result.ok && result.why !== "failed") setWhy(result.why);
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
      <label className="settings-toggle">
        <span>Notify me the day before and on the last day</span>
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => change(e.target.checked)} />
      </label>
      {why && (
        <p className="settings-note" role="alert">
          {WHY_TEXT[why]}
        </p>
      )}
    </>
  );
}
