"use client";

import { useState, type FormEvent } from "react";
import { sendReport, type ReportError } from "@/lib/api-client";
import { REPORT_ATTACH_LABEL, REPORT_ERRORS, REPORT_MAX_CHARS, REPORT_PRIVACY, REPORT_SENT, type ReportSearch } from "@/lib/report";
import { APP_VERSION } from "@/lib/version";
import { Sheet } from "./Sheet";

/**
 * "Report a problem" (v0.8.0, docs/decisions.md P12): what went wrong, in the rider's words, with
 * the app version; the search on the screen only when "Attach this search" is ticked, off each
 * time the sheet opens. Where it is kept, and for how long, is said under the box.
 */
export function ReportSheet({ search, onClose }: { search: ReportSearch | null; onClose: () => void }) {
  const [text, setText] = useState("");
  const [attach, setAttach] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "sent" | ReportError>("idle");
  const ready = text.trim().length > 0 && state !== "sending";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setState("sending");
    const failed = await sendReport({ text: text.trim(), version: APP_VERSION, ...(attach && search ? { search } : {}) });
    setState(failed ?? "sent");
  }

  return (
    <Sheet label="Report a problem" onClose={onClose}>
      <form className="sheet-body" onSubmit={submit}>
        <header className="sheet-head">
          <button type="button" className="link" onClick={onClose}>
            {state === "sent" ? "Done" : "Cancel"}
          </button>
          <h2>Report a problem</h2>
          <span />
        </header>
        {state === "sent" ? (
          <p role="status">{REPORT_SENT}</p>
        ) : (
          <>
            <label className="sheet-field">
              What went wrong?
              <textarea value={text} maxLength={REPORT_MAX_CHARS} rows={6} onChange={(e) => setText(e.target.value)} />
            </label>
            {search && (
              <label className="report-attach">
                <input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} />
                <span>{REPORT_ATTACH_LABEL}</span>
              </label>
            )}
            <p className="muted small">{REPORT_PRIVACY}</p>
            {(state === "limited" || state === "failed") && (
              <p className="error" role="alert">
                {REPORT_ERRORS[state]}
              </p>
            )}
            <button type="submit" className="primary" disabled={!ready}>
              {state === "sending" ? "Sending…" : "Send"}
            </button>
          </>
        )}
      </form>
    </Sheet>
  );
}
