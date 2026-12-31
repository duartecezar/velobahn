"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { syncOffered } from "@/lib/sync-auth";
import { appSync } from "@/lib/sync-app";
import type { SyncStatus } from "@/lib/sync-client";
import { groupedKey } from "@/lib/sync-crypto";
import { AUTH_TEXT, PAUSED_TEXT, PRIVACY_TEXT, statusText, WRONG_KEY_TEXT } from "@/lib/sync-text";

// Settings' "Account & sync" group (v0.6): optional. Signed out, what it is and Turn on sync; then the
// email, the 6-digit code, and the sync key: a new one on the first phone, to save in Passwords, or
// the one that unlocks the data already synced. Signed in, how it stands and what can be done.
//
// D8 (v0.9.1): each step the rider takes moves focus to the next thing to do (the email, the code,
// the new key's label or the key field, then the sync status), never on a refresh of its own. While
// it works, one polite line says what; an error is tied to its field. The key's contents are never
// in a live region.

const OFF: SyncStatus = { kind: "off" };
const noSync = () => () => {};

type Step =
  | { kind: "off" }
  | { kind: "email" }
  | { kind: "code"; email: string }
  | { kind: "new-key"; key: string }
  | { kind: "enter-key" };

/** A line under the form; `invalid` only when what was typed is wrong (a code, a key). */
type Note = { text: string; invalid?: boolean } | null;

export const WORKING_TEXT = { send: "Sending code\u2026", check: "Checking code\u2026", on: "Turning on sync\u2026" } as const;
export const COPY_FAILED_TEXT = "Couldn't copy the key. Select it and copy it manually.";

/** Focus an element by id, where there is a page. */
function focusId(id: string) {
  if (typeof document !== "undefined") document.getElementById(id)?.focus();
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function SyncSettings() {
  if (!syncOffered) return null;
  return <SyncGroup />;
}

function SyncGroup() {
  const sync = appSync();
  const status = useSyncExternalStore(sync?.subscribe ?? noSync, sync?.status ?? (() => OFF), () => OFF);
  // Turned on here: the status that replaces the form takes focus, once. Set before the request,
  // as the client may switch to "syncing" (and this group to the status) before it answers.
  const turnedOn = useRef(false);
  const takeFocus = () => {
    const was = turnedOn.current;
    turnedOn.current = false;
    return was;
  };
  return (
    <section className="settings-group sync-group" aria-labelledby="settings-sync">
      <h3 id="settings-sync">Account &amp; sync</h3>
      {status.kind === "off" ? <TurnOn onTurningOn={(trying) => (turnedOn.current = trying)} /> : <SignedIn status={status} takeFocus={takeFocus} />}
      <p className="muted small">{PRIVACY_TEXT}</p>
    </section>
  );
}

export function TurnOn({ onTurningOn }: { onTurningOn?: (trying: boolean) => void } = {}) {
  const sync = appSync()!;
  const [step, setStep] = useState<Step>({ kind: "off" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [typedKey, setTypedKey] = useState("");
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  // Where focus goes once the next step is on the screen; set only by what the rider did.
  const aimRef = useRef<string | null>(null);
  const aim = (id: string) => {
    aimRef.current = id;
  };
  useEffect(() => {
    const id = aimRef.current;
    if (!id) return;
    aimRef.current = null;
    focusId(id);
  }, [step, note]);

  // Signed in, but the page was reloaded before the key: on from where it was (no focus moved).
  useEffect(() => {
    const pending = sync.pendingEmail();
    if (!pending) return;
    setEmail(pending);
    void sync.checkCopy().then((next) => {
      if (next.ok) setStep(next.next === "new-key" ? { kind: "new-key", key: sync.newKey() } : { kind: "enter-key" });
    });
  }, [sync]);

  async function work<T>(text: string, task: () => Promise<T>): Promise<T> {
    setBusy(true);
    setWorking(text);
    setNote(null);
    try {
      return await task();
    } finally {
      setBusy(false);
      setWorking(null);
    }
  }

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    const field = step.kind === "code" ? "sync-code" : "sync-email";
    const sent = await work(WORKING_TEXT.send, () => sync.sendCode(email));
    if (!sent.ok) {
      aim(field);
      return setNote({ text: AUTH_TEXT[sent.error] });
    }
    setCode("");
    aim("sync-code");
    setStep({ kind: "code", email: email.trim() });
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    const verified = await work(WORKING_TEXT.check, () => sync.verifyCode(email, code));
    if (!verified.ok) {
      aim("sync-code");
      return setNote({ text: AUTH_TEXT[verified.error], invalid: verified.error === "wrong-code" });
    }
    aim(verified.next === "new-key" ? "sync-key-label" : "sync-key-enter");
    setStep(verified.next === "new-key" ? { kind: "new-key", key: sync.newKey() } : { kind: "enter-key" });
  }

  async function turnOnNew(e: FormEvent, key: string) {
    e.preventDefault();
    if (!saved) return;
    onTurningOn?.(true);
    const on = await work(WORKING_TEXT.on, () => sync.turnOnNew(key));
    if (!on.ok) {
      onTurningOn?.(false);
      setNote({ text: PAUSED_TEXT[on.error] });
    }
  }

  async function turnOnExisting(e: FormEvent) {
    e.preventDefault();
    onTurningOn?.(true);
    const on = await work(WORKING_TEXT.on, () => sync.turnOnExisting(typedKey));
    if (!on.ok) {
      onTurningOn?.(false);
      aim("sync-key-enter");
      setNote({ text: on.error === "wrong-key" ? WRONG_KEY_TEXT : PAUSED_TEXT[on.error], invalid: on.error === "wrong-key" });
    }
  }

  async function cancel() {
    // Signed in without a key: signed out again. Nothing was synced.
    if (step.kind === "new-key" || step.kind === "enter-key") await sync.signOut();
    aim("sync-turn-on");
    setStep({ kind: "off" });
    setNote(null);
  }

  const noteLine = note && (
    <p id="sync-note" className="settings-note" role="alert">
      {note.text}
    </p>
  );
  // The line is tied to the step's field; marked invalid only for a wrong code or key.
  const fieldNote = { "aria-describedby": note ? "sync-note" : undefined, "aria-invalid": note?.invalid ? true : undefined } as const;
  const workingLine = (
    <p className="sr-only" role="status">
      {working ?? ""}
    </p>
  );
  const copyKey = (key: string) => (
    <>
      <div className="backup-actions">
        <button type="button" className="pill" aria-label={copied === "yes" ? "Copied" : "Copy sync key"} onClick={async () => setCopied((await copyText(groupedKey(key))) ? "yes" : "no")}>
          {copied === "yes" ? "Copied" : "Copy"}
        </button>
      </div>
      {copied === "no" && (
        <p className="sync-copy-error" role="alert">
          {COPY_FAILED_TEXT}
        </p>
      )}
    </>
  );
  const cancelButton = (
    <button type="button" className="link" onClick={cancel} disabled={busy}>
      Cancel
    </button>
  );
  // For Passwords: the account the key belongs to. Out of sight but present: a hidden field isn't
  // offered to Passwords.
  const username = <input className="sr-only" type="email" name="username" autoComplete="username" tabIndex={-1} aria-hidden="true" value={email} readOnly />;

  return (
    <>
      {body()}
      {workingLine}
    </>
  );

  function body() {
  switch (step.kind) {
    case "off":
      return (
        <>
          <p className="muted small">
            Keep your trips, saved places and settings safe, and on all your devices. Optional. Everything is locked on this phone before it&apos;s sent, so we
            can&apos;t read it.
          </p>
          <button
            id="sync-turn-on"
            type="button"
            className="pill"
            onClick={() => {
              aim("sync-email");
              setStep({ kind: "email" });
            }}
          >
            Turn on sync
          </button>
        </>
      );
    case "email":
      return (
        <form className="sync-form" onSubmit={sendCode}>
          <label htmlFor="sync-email">Your email</label>
          <input
            id="sync-email"
            className="sync-field"
            type="email"
            name="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            {...fieldNote}
          />
          {noteLine}
          <div className="move-actions">
            <button type="submit" className="pill primary" disabled={busy}>
              Send code
            </button>
            {cancelButton}
          </div>
        </form>
      );
    case "code":
      return (
        <form className="sync-form" onSubmit={verify}>
          <label htmlFor="sync-code">Enter the 6-digit code we sent to {step.email}</label>
          <input
            id="sync-code"
            className="sync-field"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]*"
            maxLength={7}
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            {...fieldNote}
          />
          {noteLine}
          <div className="move-actions">
            <button type="submit" className="pill primary" disabled={busy}>
              Verify
            </button>
            <button type="button" className="link" onClick={() => sendCode()} disabled={busy}>
              Send a new code
            </button>
            {cancelButton}
          </div>
        </form>
      );
    case "new-key":
      return (
        <form className="sync-form" onSubmit={(e) => turnOnNew(e, step.key)}>
          {username}
          <label id="sync-key-label" htmlFor="sync-key-new" tabIndex={-1}>
            Your sync key
          </label>
          <p className="sync-key-text">{groupedKey(step.key)}</p>
          {/* The key again, as a new password: submitting this form makes an iPhone offer to save it
              in Passwords. Not read-only, which Passwords may pass over; edits are ignored. */}
          <input id="sync-key-new" className="move-code sync-key" type="password" name="password" autoComplete="new-password" value={groupedKey(step.key)} onChange={() => {}} />
          {copyKey(step.key)}
          <p className="muted small">
            You need this key to see your data on a new phone or after this phone&apos;s data is cleared. Save it in Passwords or somewhere safe. Without it,
            nobody can unlock your data, not even us.
          </p>
          <label className="settings-toggle">
            <span>I saved my sync key</span>
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
          </label>
          {noteLine}
          <div className="move-actions">
            <button type="submit" className="pill primary" disabled={busy || !saved}>
              Turn on sync
            </button>
            {cancelButton}
          </div>
        </form>
      );
    case "enter-key":
      return (
        <form className="sync-form" onSubmit={turnOnExisting}>
          {username}
          <label htmlFor="sync-key-enter">Enter your sync key</label>
          {/* A password field, so Passwords fills it in. */}
          <input
            id="sync-key-enter"
            className="move-code sync-key"
            type="password"
            name="password"
            autoComplete="current-password"
            autoCapitalize="characters"
            spellCheck={false}
            required
            value={typedKey}
            onChange={(e) => setTypedKey(e.target.value)}
            {...fieldNote}
          />
          {/* Typed by hand, what was typed, in groups, to check against the written-down key. */}
          {typedKey.trim() !== "" && <p className="sync-key-text">{groupedKey(typedKey.toUpperCase().replace(/[\s-]+/g, ""))}</p>}
          {noteLine}
          <div className="move-actions">
            <button type="submit" className="pill primary" disabled={busy}>
              Turn on sync
            </button>
            {cancelButton}
          </div>
        </form>
      );
  }
  }
}

type Confirm = "sign-out" | "delete" | null;

export function SignedIn({ status, takeFocus }: { status: SyncStatus; takeFocus?: () => boolean }) {
  const sync = appSync()!;
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const key = sync.key();
  // The button that asked (Sign out, Delete my account): Cancel goes back to it.
  const openerRef = useRef<HTMLElement | null>(null);

  // Just turned on here: the status says where sync stands, and has focus.
  useEffect(() => {
    if (takeFocus?.()) focusId("sync-status");
  }, []); // on arriving only
  // A question: Cancel first, the safe choice.
  useEffect(() => {
    if (confirm) focusId("sync-confirm-cancel");
  }, [confirm]);

  const ask = (which: Confirm, opener?: HTMLElement) => {
    openerRef.current = opener ?? null;
    setConfirm(which);
  };
  const cancelAsk = () => {
    setConfirm(null);
    setNote(null);
    openerRef.current?.focus();
  };
  // A failed delete: Cancel, enabled again, takes back the focus the disabled buttons dropped
  // (review of v0.9.1). Focus the rider moved elsewhere meanwhile stays there.
  const refocusRef = useRef(false);
  useEffect(() => {
    if (busy || !refocusRef.current) return;
    refocusRef.current = false;
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (active == null || active === document.body) focusId("sync-confirm-cancel");
  }, [busy]);

  async function signOut() {
    setBusy(true);
    await sync.signOut();
    setBusy(false);
  }

  async function deleteAccount() {
    setNote(null);
    setBusy(true);
    const done = await sync.deleteAccount();
    if (!done.ok) {
      refocusRef.current = true;
      setNote({ text: AUTH_TEXT.offline });
    } else setConfirm(null);
    setBusy(false);
  }

  return (
    <>
      <p id="sync-status" className="sync-status" role="status" tabIndex={-1}>
        {statusText(status, Date.now())}
      </p>
      <div className="backup-actions">
        <button type="button" className="pill" onClick={() => void sync.syncNow()} disabled={status.kind === "syncing"}>
          Sync now
        </button>
        <button type="button" className="pill" aria-expanded={shown} onClick={() => setShown(!shown)}>
          {shown ? "Hide sync key" : "Show sync key"}
        </button>
      </div>
      {shown && key && (
        <>
          <input className="move-code sync-key" type="text" readOnly aria-label="Your sync key" value={groupedKey(key)} onFocus={(e) => e.currentTarget.select()} />
          <div className="backup-actions">
            <button type="button" className="pill" aria-label={copied === "yes" ? "Copied" : "Copy sync key"} onClick={async () => setCopied((await copyText(groupedKey(key))) ? "yes" : "no")}>
              {copied === "yes" ? "Copied" : "Copy"}
            </button>
          </div>
          {copied === "no" && (
            <p className="sync-copy-error" role="alert">
              {COPY_FAILED_TEXT}
            </p>
          )}
        </>
      )}
      <div className="backup-actions">
        <button type="button" className="pill" onClick={(e) => ask("sign-out", e?.currentTarget)} disabled={busy}>
          Sign out
        </button>
        <button type="button" className="pill" onClick={(e) => ask("delete", e?.currentTarget)} disabled={busy}>
          Delete my account
        </button>
      </div>
      {confirm && (
        <div className="move-found" role="alert">
          <p>{confirm === "sign-out" ? "Sign out? Your data stays on this phone." : "Delete your account and the copy on our server? Your data stays on this phone."}</p>
          <div className="move-actions">
            {/* The last step of deleting: an outlined pill in the error colour, not a routine blue one. */}
            <button type="button" className={confirm === "sign-out" ? "pill primary" : "pill danger"} disabled={busy} onClick={confirm === "sign-out" ? signOut : deleteAccount}>
              {confirm === "sign-out" ? "Sign out" : "Delete my account"}
            </button>
            <button id="sync-confirm-cancel" type="button" className="link" disabled={busy} onClick={cancelAsk}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {note && (
        <p className="settings-note" role="alert">
          {note.text}
        </p>
      )}
    </>
  );
}
