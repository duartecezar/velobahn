"use client";

import { useState } from "react";
import {
  applyMove,
  collect,
  decode,
  describe,
  describeAdded,
  encode,
  hereSide,
  isEmpty,
  NEW_URL,
  OLD_HOST,
  planMove,
  planNote,
  type CodeError,
  type MovePlan,
  type Moved,
} from "@/lib/move-data";

const ERROR_TEXT: Record<Exclude<CodeError, "empty">, string> = {
  "not-a-code": "This isn't a whole Velobahn code. Copy it again on the old address and paste it here.",
  newer: "This code is from a newer Velobahn. Reload this page and paste it again.",
  nothing: "This code holds no saved places, trips or settings.",
};

/**
 * Settings' last part, on the app's two addresses only (lib/move-data.ts): the old one copies a
 * code with what this phone keeps, the new one reads it, says what is in it, and adds it.
 */
export function MoveData({ onCopied, onAdded }: { onCopied: () => void; onAdded: () => void }) {
  const [side] = useState(hereSide);
  if (side === "old") return <MoveFromHere onCopied={onCopied} />;
  if (side === "new") return <MoveToHere onAdded={onAdded} />;
  return null;
}

type Copy = { state: "idle" } | { state: "nothing" } | { state: "copied"; what: string } | { state: "manual"; what: string; code: string };

function MoveFromHere({ onCopied }: { onCopied: () => void }) {
  const [copy, setCopy] = useState<Copy>({ state: "idle" });

  async function move() {
    const moved = collect(window.localStorage);
    if (isEmpty(moved)) return setCopy({ state: "nothing" });
    const code = await encode(moved);
    const what = describe(moved);
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // No clipboard here, or not allowed: the code to copy by hand.
      return setCopy({ state: "manual", what, code });
    }
    setCopy({ state: "copied", what });
    onCopied();
    window.open(NEW_URL, "_blank", "noopener");
  }

  return (
    <section className="settings-group settings-move" aria-labelledby="settings-move">
      <h3 id="settings-move">New address</h3>
      <p className="muted small">
        Velobahn now lives at velobahn.app. Each address keeps its own saved places, trips and settings on this phone, so the new one starts empty until you
        move them. The code goes by the clipboard, never over the internet.
      </p>
      <button type="button" className="pill" onClick={move}>
        Move my data to velobahn.app
      </button>
      {copy.state === "nothing" && (
        <p className="settings-note" role="status">
          Nothing to move: there are no saved places, trips or settings here.
        </p>
      )}
      {copy.state === "copied" && (
        <p className="settings-note" role="status">
          Copied: {copy.what}. On velobahn.app, open Settings, tap &quot;Paste data from the old address&quot; and paste.
        </p>
      )}
      {copy.state === "manual" && (
        <>
          <p className="settings-note" role="status">
            Couldn&apos;t copy by itself. Copy this code ({copy.what}), then paste it on velobahn.app in Settings.
          </p>
          <textarea className="move-code" readOnly value={copy.code} aria-label="Code to copy" rows={3} onFocus={(e) => e.currentTarget.select()} />
        </>
      )}
      {copy.state !== "idle" && copy.state !== "nothing" && (
        <a className="move-open" href={NEW_URL} target="_blank" rel="noopener">
          Open velobahn.app
        </a>
      )}
    </section>
  );
}

type Paste =
  | { state: "closed" }
  | { state: "open"; text: string; error?: CodeError }
  | { state: "read"; text: string; moved: Moved; plan: MovePlan }
  | { state: "added"; what: string }
  | { state: "failed" };

function MoveToHere({ onAdded }: { onAdded: () => void }) {
  const [paste, setPaste] = useState<Paste>({ state: "closed" });

  async function read(text: string) {
    setPaste({ state: "open", text });
    const result = await decode(text);
    // A newer paste while this one was read wins.
    setPaste((now) => {
      if (now.state !== "open" || now.text !== text) return now;
      if (!result.ok) return { state: "open", text, error: result.error };
      return { state: "read", text, moved: result.moved, plan: planMove(window.localStorage, result.moved) };
    });
  }

  async function open() {
    setPaste({ state: "open", text: "" });
    try {
      // Where the browser allows it, the clipboard at once; otherwise a long press in the box.
      const text = await navigator.clipboard.readText();
      if (text.trim()) await read(text);
    } catch {
      // Not allowed: the box is there to paste into.
    }
  }

  function add(moved: Moved) {
    // Planned again just before writing, in case this address changed meanwhile.
    const plan = planMove(window.localStorage, moved);
    if (!applyMove(window.localStorage, plan)) return setPaste({ state: "failed" });
    setPaste({ state: "added", what: describeAdded(plan) });
    onAdded();
  }

  return (
    <section className="settings-group settings-move" aria-labelledby="settings-move">
      <h3 id="settings-move">From the old address</h3>
      <p className="muted small">
        Used Velobahn at {OLD_HOST}? There, open Settings and tap &quot;Move my data to velobahn.app&quot;, then paste the code here. Nothing here is replaced.
      </p>
      {paste.state === "closed" && (
        <button type="button" className="pill" onClick={open}>
          Paste data from the old address
        </button>
      )}
      {(paste.state === "open" || paste.state === "read") && (
        <textarea
          className="move-code"
          aria-label="Code from the old address"
          placeholder="Paste the code here"
          rows={3}
          value={paste.text}
          onChange={(e) => read(e.target.value)}
        />
      )}
      {paste.state === "open" && paste.error && paste.error !== "empty" && (
        <p className="settings-note" role="alert">
          {ERROR_TEXT[paste.error]}
        </p>
      )}
      {paste.state === "read" && (
        <div className="move-found" role="status">
          <p>
            <strong>{describe(paste.moved)}</strong>
          </p>
          {planNote(paste.plan) && <p className="muted small">{planNote(paste.plan)}</p>}
          <div className="move-actions">
            <button type="button" className="pill primary" onClick={() => add(paste.moved)}>
              Add them here
            </button>
            <button type="button" className="link" onClick={() => setPaste({ state: "closed" })}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {paste.state === "added" && (
        <p className="settings-note" role="status">
          {paste.what ? `Added: ${paste.what}. Tap Done to see them.` : "Nothing new: all of it was here already."}
        </p>
      )}
      {paste.state === "failed" && (
        <p className="settings-note" role="alert">
          This browser wouldn&apos;t keep the data: its storage is full or blocked.
        </p>
      )}
    </section>
  );
}
