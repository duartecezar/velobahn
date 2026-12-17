// A backup of what this phone keeps (owner, 2026-12-17): a file with the same content as the move
// code, saved on the phone and read back as a paste is. Public places only; the trips are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Place } from "../lib/contract";
import { MAP_3D_KEY, MAP_NETWORK_KEY, RIDE_MODE_KEY } from "../lib/device-prefs";
import { HISTORY_KEY, type TripRecord } from "../lib/history";
import {
  askToKeepData,
  backupFile,
  backupReminderDue,
  lastBackupText,
  restoreBackup,
  savedText,
  withBackupSaved,
  withReminderClosed,
  worthKeeping,
} from "../lib/backup";
import { collect, CODE_VERSION } from "../lib/move-data";
import { SAVED_PLACES_KEY, type SavedPlaces } from "../lib/saved-places";
import { DEFAULT_SETTINGS, parseSettings, SETTINGS_KEY, type Settings } from "../lib/settings";

class Store {
  map = new Map<string, string>();
  constructor(entries: Record<string, unknown> = {}) {
    for (const [k, v] of Object.entries(entries)) this.map.set(k, typeof v === "string" ? v : JSON.stringify(v));
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  json(k: string) {
    return JSON.parse(this.map.get(k) ?? "null");
  }
}

const berlin = (local: string) => Date.parse(`${local}+01:00`);
const NOW = berlin("2026-12-17T21:00:00");

const place = (id: string, name: string, lat: number, lon: number): Place => ({ id, kind: "place", name, lat, lon });
const PLACES: SavedPlaces = {
  home: { id: "home", name: "Home", place: place("p-alex", "Alexanderplatz", 52.5219, 13.4132) },
  places: [
    { id: "a1", name: "Tor", listId: "l1", place: place("p-tor", "Brandenburger Tor", 52.5163, 13.3777) },
    { id: "a2", name: "Feld", place: place("p-thf", "Tempelhofer Feld", 52.4731, 13.4039) },
  ],
  lists: [{ id: "l1", name: "Sights", icon: "📍" }],
};

function trip(id: string, day: number): TripRecord {
  const date = `2026-11-${String(day).padStart(2, "0")}`;
  return {
    id,
    from: "Brandenburger Tor",
    to: "Schloss Charlottenburg",
    startedAt: `${date}T08:00:00.000Z`,
    endedAt: `${date}T08:40:00.000Z`,
    arrived: true,
    bikeM: 3200,
    transitM: 6100,
    transitMin: 14,
    lines: ["S7"],
    track: [{ kind: "bike", points: [[13.3777, 52.5163], [13.3801, 52.5167]] }],
  };
}

const SETTINGS: Settings = { ...DEFAULT_SETTINGS, ticket: "AB", speedKmh: 15 };

function phone() {
  return new Store({
    [SETTINGS_KEY]: SETTINGS,
    [SAVED_PLACES_KEY]: PLACES,
    [HISTORY_KEY]: [trip("t2", 20), trip("t1", 18)],
    [RIDE_MODE_KEY]: "any",
  });
}

test("the file: named by the Berlin date, the move code's content and format version, as JSON", () => {
  const file = backupFile(phone(), NOW);
  assert.equal(file.name, "velobahn-backup-2026-12-17.json");
  assert.equal(file.type, "application/json");
  // Past midnight in Berlin while it is still the day before in UTC.
  assert.equal(backupFile(phone(), Date.parse("2026-12-31T23:30:00Z")).name, "velobahn-backup-2027-01-01.json");
  const payload = JSON.parse(file.text);
  assert.equal(payload.v, CODE_VERSION);
  assert.deepEqual(Object.keys(payload.keys).sort(), [HISTORY_KEY, RIDE_MODE_KEY, SAVED_PLACES_KEY, SETTINGS_KEY].sort());
  assert.deepEqual(payload.keys[HISTORY_KEY], [trip("t2", 20), trip("t1", 18)]);
  // The file says when it was made, so a phone restored from it knows there is a backup.
  assert.deepEqual(payload.keys[SETTINGS_KEY], { ...SETTINGS, lastBackupAt: "2026-12-17" });
  assert.equal(file.trips, 2);
  assert.equal(file.places, 3);
});

test("what a save says, and the last backup's date", () => {
  assert.equal(savedText(backupFile(phone(), NOW)), "Saved: 2 trips, 3 places.");
  assert.equal(savedText({ trips: 1, places: 1 }), "Saved: 1 trip, 1 place.");
  assert.equal(savedText({ trips: 0, places: 0 }), "Saved: 0 trips, 0 places.");
  assert.equal(lastBackupText(DEFAULT_SETTINGS), "No backup yet");
  assert.equal(lastBackupText(withBackupSaved(DEFAULT_SETTINGS, NOW)), "Last backup: Thu 17 Dec");
});

test("round trip: save, wipe the phone, restore, and it holds the same data", () => {
  const before = phone();
  const file = backupFile(before, NOW);
  // The save went through: the phone keeps its date.
  before.setItem(SETTINGS_KEY, JSON.stringify(withBackupSaved(SETTINGS, NOW)));
  const wiped = new Store();
  const result = restoreBackup(wiped, file.text);
  assert.deepEqual(result, { ok: true, added: "3 saved places · 2 trips · settings" });
  assert.deepEqual(collect(wiped), collect(before));
});

test("restoring into a phone with data adds by id, never twice, and replaces nothing", () => {
  const file = backupFile(phone(), NOW);
  const own: Settings = { ...DEFAULT_SETTINGS, bike: "ebike", speedKmh: 17, elevators: "required" };
  const here = new Store({
    [SETTINGS_KEY]: own,
    [HISTORY_KEY]: [trip("t3", 25), trip("t1", 18)],
    [SAVED_PLACES_KEY]: { places: [PLACES.places[1]], lists: [] },
  });
  assert.deepEqual(restoreBackup(here, file.text), { ok: true, added: "2 saved places · 1 trip" });
  assert.deepEqual(
    here.json(HISTORY_KEY).map((t: TripRecord) => t.id),
    ["t3", "t2", "t1"],
  );
  assert.equal(here.json(SAVED_PLACES_KEY).places.length, 2);
  assert.deepEqual(parseSettings(here.json(SETTINGS_KEY)), own);
  // The same file again: nothing new.
  const again = here.map.get(HISTORY_KEY);
  assert.deepEqual(restoreBackup(here, file.text), { ok: true, added: "" });
  assert.equal(here.map.get(HISTORY_KEY), again);
});

test("not a backup: empty, garbage, a move code, a wrong shape; nothing is written", () => {
  const code = "velobahn:j:" + btoa(JSON.stringify({ v: 1, keys: { [RIDE_MODE_KEY]: "bike" } }));
  const wrong = ["", "  \n", "hello", "{", "[]", "null", "{}", '{"v":1}', code, JSON.stringify({ v: 1, keys: { [SETTINGS_KEY]: "fast" } })];
  wrong.push(JSON.stringify({ v: 1, keys: { [HISTORY_KEY]: { t1: trip("t1", 18) } } }));
  wrong.push(JSON.stringify({ v: 0, keys: { [RIDE_MODE_KEY]: "bike" } }));
  for (const text of wrong) {
    const here = phone();
    const before = new Map(here.map);
    assert.deepEqual(restoreBackup(here, text), { ok: false, error: "not-a-backup" }, text);
    assert.deepEqual(here.map, before);
  }
});

test("a file from a newer Velobahn is not read", () => {
  const here = new Store();
  assert.deepEqual(restoreBackup(here, JSON.stringify({ v: CODE_VERSION + 1, keys: { [RIDE_MODE_KEY]: "bike" } })), { ok: false, error: "newer" });
  assert.equal(here.map.size, 0);
});

test("a backup that holds nothing (from an empty phone): said so, and nothing is written", () => {
  // A phone just opened: only the map's two choices, stored at their defaults.
  const empty = backupFile(new Store({ [MAP_3D_KEY]: "0", [MAP_NETWORK_KEY]: "1" }), NOW);
  assert.equal(savedText(empty), "Saved: 0 trips, 0 places.");
  const here = new Store({ [SETTINGS_KEY]: SETTINGS });
  const before = new Map(here.map);
  assert.deepEqual(restoreBackup(here, empty.text), { ok: false, error: "nothing" });
  assert.deepEqual(here.map, before);
  assert.deepEqual(restoreBackup(new Store(), JSON.stringify({ v: CODE_VERSION, keys: {} })), { ok: false, error: "nothing" });
  // One setting chosen is something to restore.
  const chosen = backupFile(new Store({ [RIDE_MODE_KEY]: "bike" }), NOW);
  assert.deepEqual(restoreBackup(new Store(), chosen.text), { ok: true, added: "settings" });
});

test("a backup whose data is all here already: nothing new", () => {
  const here = phone();
  const file = backupFile(here, NOW);
  assert.deepEqual(restoreBackup(here, file.text), { ok: true, added: "" });
});

test("storage that won't keep anything: failed", () => {
  const full = new Store();
  full.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  assert.deepEqual(restoreBackup(full, backupFile(phone(), NOW).text), { ok: false, error: "failed" });
});

test("the reminder: from 5 trips, without a backup or one over 30 days old, hidden 30 days when closed", () => {
  const day = (date: string) => berlin(`${date}T12:00:00`);
  assert.equal(backupReminderDue(DEFAULT_SETTINGS, 4, NOW), false);
  assert.equal(backupReminderDue(DEFAULT_SETTINGS, 5, NOW), true);
  const saved = withBackupSaved(DEFAULT_SETTINGS, day("2026-11-17"));
  assert.equal(saved.lastBackupAt, "2026-11-17");
  assert.equal(backupReminderDue(saved, 40, day("2026-12-17")), false, "30 days old");
  assert.equal(backupReminderDue(saved, 40, day("2026-12-18")), true, "31 days old");
  const closed = withReminderClosed(DEFAULT_SETTINGS, day("2026-12-01"));
  assert.equal(closed.backupReminderClosedAt, "2026-12-01");
  assert.equal(backupReminderDue(closed, 40, day("2026-12-30")), false, "closed 29 days ago");
  assert.equal(backupReminderDue(closed, 40, day("2026-12-31")), true, "closed 30 days ago");
  // A backup saved clears the closed date: the next one counts from the backup.
  assert.equal(withBackupSaved(closed, day("2026-12-02")).backupReminderClosedAt, undefined);
});

test("old settings load unchanged; the backup's dates are kept only when they are dates", () => {
  const old = { bike: "ebike", speedKmh: 17, avoid: ["tram"], ticket: "AB", elevators: "required", elevatorsByHand: true };
  assert.deepEqual(parseSettings(old), old);
  assert.deepEqual(parseSettings({ ...old, lastBackupAt: "2026-12-17", backupReminderClosedAt: "2026-12-01" }), {
    ...old,
    lastBackupAt: "2026-12-17",
    backupReminderClosedAt: "2026-12-01",
  });
  for (const bad of ["yesterday", "2026-02-30", 20261217, null, "2026-12-17T10:00"])
    assert.deepEqual(parseSettings({ ...old, lastBackupAt: bad, backupReminderClosedAt: bad }), old);
});

test("worth keeping: a trip, a saved place or a ticket date; not the settings alone", () => {
  assert.equal(worthKeeping(new Store()), false);
  assert.equal(worthKeeping(new Store({ [SETTINGS_KEY]: SETTINGS, [RIDE_MODE_KEY]: "bike" })), false);
  assert.equal(worthKeeping(new Store({ [HISTORY_KEY]: [trip("t1", 18)] })), true);
  assert.equal(worthKeeping(new Store({ [SAVED_PLACES_KEY]: { places: [PLACES.places[0]], lists: [] } })), true);
  assert.equal(worthKeeping(new Store({ [SETTINGS_KEY]: { ...SETTINGS, ticketFrom: "2026-12-16", ticketTo: "2027-01-15" } })), true);
});

test("asking the browser to keep the data: once, only where it can, never failing", async () => {
  // No API here: nothing to ask, and asking later still works.
  askToKeepData(undefined);
  askToKeepData({});
  let asked = 0;
  const refusing = { persist: () => (asked++, Promise.reject(new Error("no"))) };
  askToKeepData(refusing);
  askToKeepData(refusing);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked, 1);
});
