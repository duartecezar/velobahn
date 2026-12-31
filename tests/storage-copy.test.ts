// D3 (v0.9.0): where the rider's data is kept is said the same way everywhere, and agrees with sync:
// "on this device", plus, where the app offers sync, that turning it on keeps a locked copy on the
// server. No screen that can show with sync on says "only on this phone", "only in this browser" or
// "never sent anywhere"; a build without sync never mentions it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { BACKUP_SYNC_TEXT, GPS_TEXT, HISTORY_TEXT, SAVED_TEXT, SYNC_COPY_TEXT, withSyncCopy } from "../lib/storage-text";
import { componentHarness } from "./component-harness";

test("the words, as decided", () => {
  assert.equal(
    GPS_TEXT,
    "Start follows you on the map with GPS. We use your location to find a route from where you are or to reroute you. To avoid cobblestones, we send the start and end of that bike leg to BRouter. History saves the path you rode on this device.",
  );
  assert.equal(SAVED_TEXT, "Saved places are stored on this device.");
  assert.equal(
    HISTORY_TEXT,
    "This device saves each trip and the path you rode. For CSV export, we send the start and end once to look up missing street addresses. You choose where to share the file. Tap a trip for its map or swipe left to delete it.",
  );
  assert.equal(BACKUP_SYNC_TEXT, "Sync sends a locked copy of your trips, saved places and settings to the server. Save a backup for a separate copy you can restore.");
  assert.equal(SYNC_COPY_TEXT, "With sync on, Velobahn also saves a locked copy on the server.");
  assert.equal(withSyncCopy(SAVED_TEXT, false), SAVED_TEXT, "no sync: no word of it");
  assert.equal(withSyncCopy(SAVED_TEXT, true), "Saved places are stored on this device. With sync on, Velobahn also saves a locked copy on the server.");
});

test("the four notes use the words, with the sync sentence where sync is offered", () => {
  const uses = (file: string, text: string) => assert.match(readFileSync(new URL(`../components/${file}`, import.meta.url), "utf8"), new RegExp(`withSyncCopy\\(${text}, syncOffered\\)`), `${file}: ${text}`);
  uses("Planner.tsx", "GPS_TEXT");
  uses("Planner.tsx", "SAVED_TEXT");
  uses("SavedPlacesSheet.tsx", "SAVED_TEXT");
  uses("HistorySheet.tsx", "HISTORY_TEXT");
});

test("no screen says the data never leaves the phone, except Backup's own notes while sync is off", () => {
  const STALE = /only on this phone|only in this browser|only on this device|never sent anywhere|stay only|Saved only/;
  for (const file of ["Planner.tsx", "HistorySheet.tsx", "SavedPlacesSheet.tsx", "SettingsSheet.tsx", "SyncSettings.tsx", "TripPanel.tsx", "ItineraryList.tsx"]) {
    const code = readFileSync(new URL(`../components/${file}`, import.meta.url), "utf8").replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
    assert.doesNotMatch(code, STALE, file);
  }
  // Backup.tsx: its group shows the local warning only when sync is off; its History line hides with sync on.
  const backup = readFileSync(new URL("../components/Backup.tsx", import.meta.url), "utf8");
  assert.match(backup, /syncOn \? \(\s*<p className="storage-note">\{BACKUP_SYNC_TEXT\}<\/p>\s*\) : \(\s*<p className="muted small">\s*Your trips, saved places and settings live only on this phone/);
  assert.match(backup, /if \(readSyncState\(window\.localStorage\) \|\| !backupReminderDue/);
});

function settings(status: { kind: string } | null) {
  const host = componentHarness("SettingsSheet", "SettingsSheet", {
    "./Sheet": { Sheet: "Sheet" },
    "./Backup": { BackupSettings: "BackupSettings" },
    "./SyncSettings": { SyncSettings: "SyncSettings" },
    "./TicketPush": { TicketPush: "TicketPush" },
    "./MoveData": { MoveData: "MoveData" },
    "@/lib/speech": { canSpeak: () => false, speak() {} },
    "@/lib/pwa": { installHintShown: () => false, phoneNow: () => 0 },
    "@/lib/sync-app": { appSync: () => status && { subscribe: () => () => {}, status: () => status } },
  });
  host.render({ settings: DEFAULT_SETTINGS, offered: status !== null, onChange() {}, onClose() {}, onCopied() {}, onAdded() {} });
  return host.find("BackupSettings").syncOn;
}

test("Settings tells Backup whether sync is on: syncing, synced and paused count; off and no database don't", () => {
  assert.equal(settings(null), false);
  assert.equal(settings({ kind: "off" }), false);
  for (const kind of ["syncing", "synced", "paused"]) assert.equal(settings({ kind }), true, kind);
});

test("review 6: the Home Screen hint suggests sync only where the app offers it", () => {
  const hint = (offered: boolean) => {
    const host = componentHarness("SettingsSheet", "SettingsSheet", {
      "./Sheet": { Sheet: "Sheet" },
      "./Backup": { BackupSettings: "BackupSettings" },
      "./SyncSettings": { SyncSettings: "SyncSettings" },
      "./TicketPush": { TicketPush: "TicketPush" },
      "./MoveData": { MoveData: "MoveData" },
      "@/lib/speech": { canSpeak: () => false, speak() {} },
      "@/lib/pwa": { installHintShown: () => true, phoneNow: () => 0 },
      "@/lib/sync-app": { appSync: () => null },
    });
    const tree = host.render({ settings: DEFAULT_SETTINGS, offered, onChange() {}, onClose() {}, onCopied() {}, onAdded() {} });
    const out: string[] = [];
    const walk = (n: any): void => {
      if (n == null || typeof n === "boolean") return;
      if (typeof n !== "object") return void out.push(String(n));
      if (Array.isArray(n)) return n.forEach(walk);
      walk(n.props?.children);
    };
    walk(tree);
    return out.join(" ");
  };
  // D7 (v0.9.1) rewords the hint; sync is still mentioned only where it is offered.
  const local = hint(false);
  assert.match(local, /Tap Share, then Add to Home Screen\. The Home Screen app keeps its data separate from Safari\. Save a backup here and restore it there\./);
  assert.doesNotMatch(local, /sync/i);
  assert.match(hint(true), /Save a backup here and restore it there\. You can also use sync\./);
});

test("review 8: the storage notes share one 13px/1.4 muted style", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const at = css.indexOf("\n.storage-note {");
  assert.ok(at >= 0);
  const rule = css.slice(at, css.indexOf("\n}", at)).replace(/\s+/g, " ");
  assert.match(rule, /color: var\(--muted\); font-size: 13px; line-height: 1\.4;/);
  const source = (f: string) => readFileSync(new URL(`../components/${f}`, import.meta.url), "utf8");
  assert.match(source("Planner.tsx"), /<p className="storage-note">\{withSyncCopy\(GPS_TEXT, syncOffered\)\}/);
  assert.match(source("Planner.tsx"), /<section className="saved storage-note">/);
  assert.match(source("HistorySheet.tsx"), /<p className="storage-note">\{withSyncCopy\(HISTORY_TEXT/);
  assert.match(source("SavedPlacesSheet.tsx"), /<p className="storage-note">\{withSyncCopy\(SAVED_TEXT/);
  assert.match(source("Backup.tsx"), /<p className="storage-note">\{BACKUP_SYNC_TEXT\}/);
});
