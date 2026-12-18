"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { syncOffered } from "@/lib/sync-auth";
import { appSync } from "@/lib/sync-app";
import type { SyncStatus } from "@/lib/sync-client";
import { groupedKey } from "@/lib/sync-crypto";
import { AUTH_TEXT, PAUSED_TEXT, PRIVACY_TEXT, statusText, WRONG_KEY_TEXT } from "@/lib/sync-text";

// Settings' "Account & sync" group (v0.6): optional. Signed out, what it is and Turn on sync; then the
// email, the 6-digit code, and the sync key: a new one on the first phone, to save in Passwords, or
// the one that unlocks the data already synced. Signed in, how it stands and what can be done.

const OFF: SyncStatus = { kind: "off" };
const noSync = () => () => {};

type Step =
  | { kind: "off" }
  | { kind: "email" }
  | { kind: "code"; email: string }
  | { kind: "new-key"; key: string }
  | { kind: "enter-key" };

type Note = { text: string } | null;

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
  return (
    <section className="settings-group sync-group" aria-labelledby="settings-sync">
      <h3 id="settings-sync">Account &amp; sync</h3>
      {status.kind === "off" ? <TurnOn /> : <SignedIn status={status} />}
      <p className="muted small">{PRIVACY_TEXT}</p>
    </section>
  );
}

export function TurnOn() {
  const sync = appSync()!;
  const [step, setStep] = useState<Step>({ kind: "off" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [typedKey, setTypedKey] = useState("");
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);

  // Signed in, but the page was reloaded before the key: on from where it was.
  useEffect(() => {
    const pending = sync.pendingEmail();
    if (!pending) return;
    setEmail(pending);
    void sync.checkCopy().then((next) => {
      if (next.ok) setStep(next.next === "new-key" ? { kind: "new-key", key: sync.newKey() } : { kind: "enter-key" });
    });
  }, [sync]);

  async function work<T>(task: () => Promise<T>): Promise<T> {
    setBusy(true);
    setNote(null);
    try {
      return await task();
    } finally {
      setBusy(false);
    }
  }

  async function sendCode(e?: FormEvent) {
    e?.preventDefault();
    const sent = await work(() => sync.sendCode(email));
    if (!sent.ok) return setNote({ text: AUTH_TEXT[sent.error] });
    setCode("");
    setStep({ kind: "code", email: email.trim() });
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    const verified = await work(() => sync.verifyCode(email, code));
    if (!verified.ok) return setNote({ text: AUTH_TEXT[verified.error] });
    setStep(verified.next === "new-key" ? { kind: "new-key", key: sync.newKey() } : { kind: "enter-key" });
  }

  async function turnOnNew(e: FormEvent, key: string) {
    e.preventDefault();
    if (!saved) return;
    const on = await work(() => sync.turnOnNew(key));
    if (!on.ok) setNote({ text: PAUSED_TEXT[on.error] });
  }

  async function turnOnExisting(e: FormEvent) {
    e.preventDefault();
    const on = await work(() => sync.turnOnExisting(typedKey));
    if (!on.ok) setNote({ text: on.error === "wrong-key" ? WRONG_KEY_TEXT : PAUSED_TEXT[on.error] });
  }

  async function cancel() {
    // Signed in without a key: signed out again. Nothing was synced.
    if (step.kind === "new-key" || step.kind === "enter-key") await sync.signOut();
    setStep({ kind: "off" });
    setNote(null);
  }

  const noteLine = note && (
    <p className="settings-note" role="alert">
      {note.text}
    </p>
  );
  const cancelButton = (
    <button type="button" className="link" onClick={cancel} disabled={busy}>
      Cancel
    </button>
  );
  // For Passwords: the account the key belongs to. Out of sight but present: a hidden field isn't
  // offered to Passwords.
  const username = <input className="sr-only" type="email" name="username" autoComplete="username" tabIndex={-1} aria-hidden="true" value={email} readOnly />;

  switch (step.kind) {
    case "off":
      return (
        <>
          <p className="muted small">
            Keep your trips, saved places and settings safe, and on all your devices. Optional. Everything is locked on this phone before it&apos;s sent, so we
            can&apos;t read it.
          </p>
          <button type="button" className="pill" onClick={() => setStep({ kind: "email" })}>
            Turn on sync
          </button>
        </>
      );
    case "email":
      return (
        <form className="sync-form" onSubmit={sendCode}>
          <label htmlFor="sync-email">Your email</label>
          <input id="sync-email" className="sync-field" type="email" name="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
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
          <label htmlFor="sync-key-new">Your sync key</label>
          <p className="sync-key-text">{groupedKey(step.key)}</p>
          {/* The key again, as a new password: submitting this form makes an iPhone offer to save it
              in Passwords. Not read-only, which Passwords may pass over; edits are ignored. */}
          <input id="sync-key-new" className="move-code sync-key" type="password" name="password" autoComplete="new-password" value={groupedKey(step.key)} onChange={() => {}} />
          <div className="backup-actions">
            <button type="button" className="pill" onClick={async () => setCopied(await copyText(groupedKey(step.key)))}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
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

type Confirm = "sign-out" | "delete" | null;

export function SignedIn({ status }: { status: SyncStatus }) {
  const sync = appSync()!;
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const key = sync.key();

  async function signOut() {
    setBusy(true);
    await sync.signOut();
    setBusy(false);
  }

  async function deleteAccount() {
    setBusy(true);
    const done = await sync.deleteAccount();
    setBusy(false);
    if (!done.ok) setNote({ text: AUTH_TEXT.offline });
    else setConfirm(null);
  }

  return (
    <>
      <p className="sync-status" role="status">
        {statusText(status, Date.now())}
      </p>
      <div className="backup-actions">
        <button type="button" className="pill" onClick={() => void sync.syncNow()} disabled={status.kind === "syncing"}>
          Sync now
        </button>
        <button type="button" className="pill" aria-expanded={shown} onClick={() => setShown(!shown)}>
          Show sync key
        </button>
      </div>
      {shown && key && (
        <>
          <input className="move-code sync-key" type="text" readOnly aria-label="Your sync key" value={groupedKey(key)} onFocus={(e) => e.currentTarget.select()} />
          <div className="backup-actions">
            <button type="button" className="pill" onClick={async () => setCopied(await copyText(groupedKey(key)))}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </>
      )}
      <div className="backup-actions">
        <button type="button" className="pill" onClick={() => setConfirm("sign-out")} disabled={busy}>
          Sign out
        </button>
        <button type="button" className="pill" onClick={() => setConfirm("delete")} disabled={busy}>
          Delete my account
        </button>
      </div>
      {confirm && (
        <div className="move-found" role="alert">
          <p>{confirm === "sign-out" ? "Sign out? Your data stays on this phone." : "Delete your account and the copy on our server? Your data stays on this phone."}</p>
          <div className="move-actions">
            <button type="button" className="pill primary" disabled={busy} onClick={confirm === "sign-out" ? signOut : deleteAccount}>
              {confirm === "sign-out" ? "Sign out" : "Delete my account"}
            </button>
            <button type="button" className="link" disabled={busy} onClick={() => setConfirm(null)}>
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
