"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { sendReport } from "@/lib/api-client";
import {
  REPORT_ATTACH_LABEL,
  REPORT_ERRORS,
  REPORT_HELP,
  REPORT_MAX_CHARS,
  REPORT_PRIVACY,
  REPORT_SENDING,
  REPORT_SENT,
  reportCount,
  reportIncludes,
  reportPlaces,
  type ReportSearch,
} from "@/lib/report";
import { APP_VERSION } from "@/lib/version";
import { Sheet, type ReturnFocus } from "./Sheet";

type State = "idle" | "sending" | "sent" | keyof typeof REPORT_ERRORS;

/** The focused element, or null where there is no page (the server, tests). */
const activeElement = () => (typeof document !== "undefined" ? document.activeElement : null);

/**
 * "Report a problem" (v0.8.0, docs/decisions.md P12; v0.9.0, D4 and D5): what went wrong, in the
 * rider's words, with the app version; the search on the screen only when "Attach this search" is
 * ticked, off each time the sheet opens, with the two names and the number of routes it would add
 * said before ticking. What the report keeps is said under it in both cases.
 *
 * Opens on Cancel (the keyboard waits for the rider to choose the field). While sending, nothing can
 * be changed and Cancel says Close: closing doesn't cancel. A failure gives the text and the choice
 * back; a sent report says so in a status that stays, with focus on Done. It never closes by itself.
 */
export function ReportSheet({
  search,
  onClose,
  returnFocus,
}: {
  search: ReportSearch | null;
  onClose: () => void;
  /** Where focus goes back on closing (D5): the button that opened the sheet, else a fallback. */
  returnFocus?: ReturnFocus;
}) {
  const [text, setText] = useState("");
  const [attach, setAttach] = useState(false);
  const [state, setState] = useState<State>("idle");
  // A second tap before the first re-render sends nothing more.
  const busyRef = useRef(false);
  const doneRef = useRef<HTMLButtonElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  // After a failure, focus goes back to Send if sending had left it on Close or nowhere.
  const refocusSendRef = useRef(false);
  const sending = state === "sending";
  const ready = text.trim().length > 0 && !sending;

  // The form gone, focus moves to Done, which closes; the status says the report was sent once.
  // A failure gives Send its focus back, so Enter tries again (review of v0.9.0).
  useEffect(() => {
    if (state === "sent") doneRef.current?.focus();
    else if (refocusSendRef.current && state !== "sending") {
      refocusSendRef.current = false;
      sendRef.current?.focus();
    }
  }, [state]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || busyRef.current) return;
    busyRef.current = true;
    // Send is about to be disabled: focus on it would fall to the page, so it moves to Close.
    if (sendRef.current && activeElement() === sendRef.current) doneRef.current?.focus();
    setState("sending");
    const failed = await sendReport({ text: text.trim(), version: APP_VERSION, ...(attach && search ? { search } : {}) });
    busyRef.current = false;
    // Focus put elsewhere in the form on purpose stays there.
    const active = activeElement();
    refocusSendRef.current = failed !== null && (active === null || active === doneRef.current || active === document.body);
    const offline = failed === "failed" && typeof navigator !== "undefined" && navigator.onLine === false;
    setState(offline ? "offline" : (failed ?? "sent"));
  }

  const error = state === "limited" || state === "failed" || state === "offline" ? REPORT_ERRORS[state] : null;

  return (
    <Sheet label="Report a problem" onClose={onClose} returnFocus={returnFocus}>
      <form className="sheet-body report" onSubmit={submit}>
        <header className="sheet-head">
          {/* First in the sheet, so it opens here; Close while sending, Done once sent. */}
          <button ref={doneRef} type="button" className="link" data-autofocus onClick={onClose}>
            {state === "sent" ? "Done" : sending ? "Close" : "Cancel"}
          </button>
          <h2>Report a problem</h2>
          <span />
        </header>
        {state !== "sent" && (
          <>
            <div className="report-field">
              <label className="sheet-field" htmlFor="report-text">
                What went wrong?
              </label>
              <textarea
                id="report-text"
                value={text}
                maxLength={REPORT_MAX_CHARS}
                rows={6}
                readOnly={sending}
                aria-describedby="report-help report-count"
                onChange={(e) => setText(e.target.value)}
              />
              <div className="report-help">
                <span id="report-help">{REPORT_HELP}</span>
                <span id="report-count">{reportCount(text)}</span>
              </div>
            </div>
            {search && (
              <label className="report-attach">
                <input
                  type="checkbox"
                  checked={attach}
                  disabled={sending}
                  aria-labelledby="report-attach-label"
                  aria-describedby="report-places report-includes"
                  onChange={(e) => setAttach(e.target.checked)}
                />
                <span>
                  <span id="report-attach-label" className="report-attach-label">
                    {REPORT_ATTACH_LABEL}
                  </span>
                  <span id="report-places" className="report-attach-what">
                    {reportPlaces(search)}
                  </span>
                  <span id="report-includes" className="report-attach-what">
                    {reportIncludes(search)}
                  </span>
                </span>
              </label>
            )}
            <p className="report-privacy">{REPORT_PRIVACY}</p>
            {error && (
              <p className="report-error" role="alert">
                {error}
              </p>
            )}
            <button ref={sendRef} type="submit" className="primary" disabled={!ready}>
              {sending ? REPORT_SENDING : "Send"}
            </button>
          </>
        )}
        {/* One polite status for the whole sheet, there from the start so its news is read once:
            "Sending…" (said, the button shows it), then the thanks, which stays. */}
        <p role="status" className={state === "sent" ? "report-sent" : "sr-only"}>
          {sending ? REPORT_SENDING : state === "sent" ? REPORT_SENT : ""}
        </p>
      </form>
    </Sheet>
  );
}
