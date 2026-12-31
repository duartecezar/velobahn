// The backup in Settings and its reminder in the History sheet (owner, 2026-12-17): saving goes
// through the share sheet or a download, restoring through a file. Trips made up, no real places.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { HISTORY_KEY, type TripRecord } from "../lib/history";
import { DEFAULT_SETTINGS, SETTINGS_KEY, type Settings } from "../lib/settings";
import { componentHarness } from "./component-harness";

const berlin = (local: string) => Date.parse(`${local}+01:00`);
const NOW = berlin("2026-12-17T21:00:00");

function trip(id: string, day: number): TripRecord {
  const date = `2026-11-${String(day).padStart(2, "0")}`;
  return {
    id,
    from: "Brandenburger Tor",
    to: "Tempelhofer Feld",
    startedAt: `${date}T08:00:00.000Z`,
    endedAt: `${date}T08:40:00.000Z`,
    arrived: true,
    bikeM: 3200,
    transitM: 0,
    transitMin: 0,
    lines: [],
  };
}

/** The text a rendered tree shows. */
function textOf(node: any): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.props?.children);
}

function phone(t: TestContext, entries: Record<string, unknown>) {
  const map = new Map(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]));
  const localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });
  t.mock.method(Date, "now", () => NOW);
  return map;
}

function view(file: "BackupSettings" | "BackupReminder", settings: Settings, how: "shared" | "downloaded" | "cancelled" = "shared", extra = {}) {
  const shared: { name: string; text: string; type?: string }[] = [];
  const changed: Settings[] = [];
  let added = 0;
  const host = componentHarness("Backup", file, {
    "@/lib/share-csv": {
      shareOrDownload: async (f: { name: string; text: string; type?: string }) => {
        shared.push(f);
        return how;
      },
    },
  });
  const props = { settings, onChange: (s: Settings) => changed.push(s), onAdded: () => added++, ...extra };
  return { host, shared, changed, added: () => added, render: () => host.render(props), text: () => textOf(host.render(props)) };
}

const FIVE = [trip("t5", 25), trip("t4", 24), trip("t3", 23), trip("t2", 22), trip("t1", 21)];

test("Settings: what it says, and no backup yet", (t) => {
  phone(t, {});
  const v = view("BackupSettings", DEFAULT_SETTINGS);
  const text = v.text();
  assert.match(text, /^Backup/);
  assert.match(
    text,
    /Your trips, saved places and settings live only on this phone\. Deleting the app's icon or clearing the browser's data deletes them\. Save a backup to keep a copy\./,
  );
  assert.match(text, /Save a backup/);
  assert.match(text, /Restore from a backup/);
  assert.match(text, /No backup yet$/);
  assert.match(view("BackupSettings", { ...DEFAULT_SETTINGS, lastBackupAt: "2026-12-03" }).text(), /Last backup: Thu 3 Dec$/);
});

test("Settings: Save a backup shares the file, then keeps the date and says what was saved", async (t) => {
  const map = phone(t, { [HISTORY_KEY]: FIVE.slice(0, 2), [SETTINGS_KEY]: DEFAULT_SETTINGS });
  const v = view("BackupSettings", DEFAULT_SETTINGS);
  v.render();
  await v.host.button("Save a backup").onClick();
  assert.equal(v.shared.length, 1);
  assert.equal(v.shared[0].name, "velobahn-backup-2026-12-17.json");
  assert.equal(v.shared[0].type, "application/json");
  assert.equal(JSON.parse(v.shared[0].text).keys[HISTORY_KEY].length, 2);
  assert.deepEqual(v.changed, [{ ...DEFAULT_SETTINGS, lastBackupAt: "2026-12-17" }]);
  assert.match(v.text(), /Saved: 2 trips, 0 places\./);
  // The file goes nowhere else: the phone's storage is as it was.
  assert.equal(map.size, 2);
});

test("Settings: a cancelled share keeps no date and says nothing", async (t) => {
  phone(t, { [HISTORY_KEY]: FIVE });
  const v = view("BackupSettings", DEFAULT_SETTINGS, "cancelled");
  v.render();
  await v.host.button("Save a backup").onClick();
  assert.deepEqual(v.changed, []);
  assert.doesNotMatch(v.text(), /Saved:/);
});

function picked(text: string) {
  return { target: { files: [{ size: text.length, text: async () => text }], value: "C:\\fakepath\\file.json" } };
}

test("Settings: Restore from a backup adds what is new, as a paste does", async (t) => {
  const map = phone(t, { [HISTORY_KEY]: [trip("t1", 21)] });
  const file = JSON.stringify({ v: 1, keys: { [HISTORY_KEY]: [trip("t2", 22), trip("t1", 21)] } });
  const v = view("BackupSettings", DEFAULT_SETTINGS);
  v.render();
  const input = v.host.find("input");
  assert.equal(input.type, "file");
  assert.equal(input.accept, ".json,application/json");
  const event = picked(file);
  await input.onChange(event);
  assert.equal(event.target.value, "", "the same file can be picked again");
  assert.match(v.text(), /Added: 1 trip\. Tap Done to see them\./);
  assert.equal(JSON.parse(map.get(HISTORY_KEY)!).length, 2);
  assert.equal(v.added(), 1);
  await v.host.find("input").onChange(picked(file));
  assert.match(v.text(), /Nothing new: all of it was here already\./);
});

test("Settings: a file that isn't a backup, from a newer Velobahn, or holding nothing, says so and adds nothing", async (t) => {
  const map = phone(t, {});
  const v = view("BackupSettings", DEFAULT_SETTINGS);
  v.render();
  for (const text of ["", "not json", JSON.stringify({ v: 1, keys: { [SETTINGS_KEY]: "fast" } })]) {
    await v.host.find("input").onChange(picked(text));
    assert.match(v.text(), /This isn't a Velobahn backup\./);
  }
  await v.host.find("input").onChange(picked(JSON.stringify({ v: 99, keys: {} })));
  assert.match(v.text(), /This backup is from a newer Velobahn\. Reload this page and try again\./);
  await v.host.find("input").onChange(picked(JSON.stringify({ v: 1, keys: {} })));
  assert.match(v.text(), /This backup holds no saved places, trips or settings\./);
  assert.equal(map.size, 0);
  assert.equal(v.added(), 0);
});

test("History: no reminder under 5 trips, nor with a recent backup", (t) => {
  phone(t, {});
  assert.equal(view("BackupReminder", DEFAULT_SETTINGS, "shared", { trips: 4 }).render(), null);
  assert.equal(view("BackupReminder", { ...DEFAULT_SETTINGS, lastBackupAt: "2026-12-01" }, "shared", { trips: 5 }).render(), null);
});

test("History: the reminder saves the same backup, and × hides it for 30 days", async (t) => {
  phone(t, { [HISTORY_KEY]: FIVE });
  const v = view("BackupReminder", DEFAULT_SETTINGS, "downloaded", { trips: 5 });
  assert.equal(v.text(), "Your trips live only on this phone. Save a backup×");
  await v.host.button("Save a backup").onClick();
  assert.equal(v.shared[0].name, "velobahn-backup-2026-12-17.json");
  assert.deepEqual(v.changed.pop(), { ...DEFAULT_SETTINGS, lastBackupAt: "2026-12-17" });
  assert.match(v.text(), /Saved: 5 trips, 0 places\./);
  const w = view("BackupReminder", DEFAULT_SETTINGS, "shared", { trips: 5 });
  w.render();
  w.host.button("Close").onClick();
  assert.deepEqual(w.changed, [{ ...DEFAULT_SETTINGS, backupReminderClosedAt: "2026-12-17" }]);
});

test("D3: with sync on (syncing or paused too), Backup says what sync keeps and what a backup adds, never 'only on this phone'", (t) => {
  phone(t, {});
  const text = view("BackupSettings", DEFAULT_SETTINGS, "shared", { syncOn: true }).text();
  assert.match(text, /Sync sends a locked copy of your trips, saved places and settings to the server\. Save a backup for a separate copy you can restore\./);
  assert.doesNotMatch(text, /only on this phone|only in this browser|never sent/);
  assert.match(text, /Save a backup/);
  assert.match(text, /Restore from a backup/);
  assert.match(view("BackupSettings", DEFAULT_SETTINGS, "shared", { syncOn: false }).text(), /live only on this phone/, "sync off: the local warning stays");
});
