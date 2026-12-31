"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { backupFile, backupReminderDue, lastBackupText, MAX_BACKUP_BYTES, restoreBackup, savedText, withBackupSaved, withReminderClosed, type BackupError } from "@/lib/backup";
import type { Settings } from "@/lib/settings";
import { shareOrDownload } from "@/lib/share-csv";
import { readSyncState } from "@/lib/sync-state";
import { BACKUP_SYNC_TEXT } from "@/lib/storage-text";

const ERROR_TEXT: Record<BackupError, string> = {
  "not-a-backup": "This isn't a Velobahn backup.",
  newer: "This backup is from a newer Velobahn. Reload this page and try again.",
  nothing: "This backup holds no saved places, trips or settings.",
  failed: "This browser wouldn't keep the data: its storage is full or blocked.",
};

/**
 * The backup file, made at the tap (sharing must follow it at once): the share sheet where it can
 * take a file, so the rider can choose Files or iCloud Drive; otherwise a download. Once saved,
 * its date is kept and what it holds is said; cancelled, nothing.
 */
async function saveBackup(settings: Settings, onChange: (next: Settings) => void): Promise<string | null> {
  const now = Date.now();
  const file = backupFile(window.localStorage, now);
  try {
    if ((await shareOrDownload(file)) === "cancelled") return null;
  } catch {
    // No file could be offered: no date kept.
    return null;
  }
  onChange(withBackupSaved(settings, now));
  return savedText(file);
}

type Note = { text: string; alert?: true } | null;

/**
 * Settings' Backup group (lib/backup.ts): save this phone's data to a file, or add one back. With
 * sync on (syncing or paused too), it says what sync keeps and what a backup adds (D3).
 */
export function BackupSettings({
  settings,
  onChange,
  onAdded,
  syncOn = false,
}: {
  settings: Settings;
  onChange: (next: Settings) => void;
  onAdded: () => void;
  syncOn?: boolean;
}) {
  const [note, setNote] = useState<Note>(null);
  const picker = useRef<HTMLInputElement>(null);

  async function save() {
    const saved = await saveBackup(settings, onChange);
    if (saved) setNote({ text: saved });
  }

  async function restore(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // The same file can be picked again.
    e.target.value = "";
    if (!file) return;
    let text = "";
    try {
      if (file.size <= MAX_BACKUP_BYTES) text = await file.text();
    } catch {
      // Unreadable: not a backup.
    }
    const result = restoreBackup(window.localStorage, text);
    if (!result.ok) return setNote({ text: ERROR_TEXT[result.error], alert: true });
    setNote({ text: result.added ? `Added: ${result.added}. Tap Done to see them.` : "Nothing new: all of it was here already." });
    onAdded();
  }

  return (
    <section className="settings-group settings-move" aria-labelledby="settings-backup">
      <h3 id="settings-backup">Backup</h3>
      {syncOn ? (
        <p className="storage-note">{BACKUP_SYNC_TEXT}</p>
      ) : (
        <p className="muted small">
          Your trips, saved places and settings live only on this phone. Deleting the app&apos;s icon or clearing the browser&apos;s data deletes them. Save
          a backup to keep a copy.
        </p>
      )}
      <div className="backup-actions">
        <button type="button" className="pill" onClick={save}>
          Save a backup
        </button>
        <button type="button" className="pill" onClick={() => picker.current?.click()}>
          Restore from a backup
        </button>
        <input ref={picker} type="file" accept=".json,application/json" hidden onChange={restore} />
      </div>
      {note && (
        <p className="settings-note" role={note.alert ? "alert" : "status"}>
          {note.text}
        </p>
      )}
      <p className="muted small">{lastBackupText(settings)}</p>
    </section>
  );
}

/** The History sheet's line, from 5 trips without a backup in 30 days; closed, away for 30 days. */
export function BackupReminder({ settings, trips, onChange }: { settings: Settings; trips: number; onChange: (next: Settings) => void }) {
  const [saved, setSaved] = useState<string | null>(null);
  if (saved)
    return (
      <p className="moved-note" role="status">
        <span>{saved}</span>
      </p>
    );
  // With sync on, the trips are kept on our server too (v0.6).
  if (readSyncState(window.localStorage) || !backupReminderDue(settings, trips, Date.now())) return null;
  return (
    <p className="moved-note" role="status">
      <span>
        Your trips live only on this phone.{" "}
        <button type="button" className="link" onClick={async () => setSaved(await saveBackup(settings, onChange))}>
          Save a backup
        </button>
      </span>
      <button type="button" aria-label="Close" onClick={() => onChange(withReminderClosed(settings, Date.now()))}>
        ×
      </button>
    </p>
  );
}
