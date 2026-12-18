// When things changed, for sync (v0.6): new optional fields, stamped where the rider changes
// something, never by a move, a backup or a sync. Stored data from before has none and loads as it
// was. Made-up places and trips.
import assert from "node:assert/strict";
import { test } from "node:test";
import { markWork, parseHistory, type TripRecord } from "../lib/history";
import { parseSavedPlaces, putList, putPlace, removeList, removePlace, setSlot, showSlot, stampPlaces, type SavedPlaces } from "../lib/saved-places";
import { DEFAULT_SETTINGS, parseSettings, stampSettings } from "../lib/settings";

const T = Date.parse("2026-12-18T09:00:00Z");
const place = (id: string, lat = 52.5) => ({ id: `p-${id}`, kind: "address" as const, name: `Musterweg ${id}`, lat, lon: 13.4 });
const trip = (id: string, extra: Partial<TripRecord> = {}): TripRecord => ({
  id, from: "Start", to: "End", startedAt: "2026-12-01T08:00:00Z", endedAt: "2026-12-01T08:30:00Z",
  arrived: true, bikeM: 3000, transitM: 0, transitMin: 0, lines: [], ...extra,
});
const OLD_PLACES = {
  home: { id: "home", name: "Home", place: place("1") },
  shownSlots: ["work"],
  work: { id: "work", name: "Work", place: place("2") },
  places: [{ id: "a", name: "Café", listId: "l1", place: place("3") }],
  lists: [{ id: "l1", name: "Coffee", icon: "☕" }],
};

test("data stored before has no timestamps and loads exactly as it was", () => {
  assert.deepEqual(parseSavedPlaces(OLD_PLACES), OLD_PLACES);
  const settings = { ...DEFAULT_SETTINGS, speedKmh: 18, lastBackupAt: "2026-12-10" };
  assert.deepEqual(parseSettings(settings), settings);
  assert.deepEqual(parseHistory([trip("t1", { work: true })]), [trip("t1", { work: true })]);
});

test("timestamps are kept when they are times, dropped otherwise", () => {
  const stamped = parseSavedPlaces({
    ...OLD_PLACES,
    shownUpdatedAt: T,
    home: { ...OLD_PLACES.home, updatedAt: T },
    places: [{ ...OLD_PLACES.places[0], updatedAt: "yesterday" }],
    lists: [{ ...OLD_PLACES.lists[0], updatedAt: -5 }],
  })!;
  assert.equal(stamped.shownUpdatedAt, T);
  assert.equal(stamped.home?.updatedAt, T);
  assert.equal("updatedAt" in stamped.places[0], false);
  assert.equal("updatedAt" in stamped.lists[0], false);
  assert.equal(parseSettings({ ...DEFAULT_SETTINGS, settingsUpdatedAt: T }).settingsUpdatedAt, T);
  assert.equal("settingsUpdatedAt" in parseSettings({ ...DEFAULT_SETTINGS, settingsUpdatedAt: NaN }), false);
  assert.equal(parseHistory([trip("t1", { workAt: T })])[0].workAt, T);
  assert.equal("workAt" in parseHistory([{ ...trip("t1"), workAt: "now" }])[0], false);
});

test("settings: stamped when the rider changes one; not for the backup's own dates, not when nothing changed", () => {
  const before = { ...DEFAULT_SETTINGS, settingsUpdatedAt: T - 1000 };
  assert.equal(stampSettings(before, { ...before, speedKmh: 20 }, T).settingsUpdatedAt, T);
  assert.equal(stampSettings(before, { ...before, lastBackupAt: "2026-12-18" }, T).settingsUpdatedAt, T - 1000);
  assert.equal(stampSettings(before, { ...before, backupReminderClosedAt: "2026-12-18" }, T).settingsUpdatedAt, T - 1000);
  assert.equal(stampSettings(before, { ...before }, T).settingsUpdatedAt, T - 1000);
  assert.equal("settingsUpdatedAt" in stampSettings(DEFAULT_SETTINGS, { ...DEFAULT_SETTINGS }, T), false);
});

test("saved places: each changed entry, list or the fixed places shown is stamped; what's removed is named", () => {
  const before = parseSavedPlaces(OLD_PLACES)!;
  const stamp = (next: SavedPlaces) => stampPlaces(before, next, T);

  const renamed = stamp(putPlace(before, { ...before.places[0], name: "Café am Eck" }));
  assert.equal(renamed.saved.places[0].updatedAt, T);
  assert.equal("updatedAt" in renamed.saved.home!, false, "untouched: unstamped");
  assert.deepEqual(renamed.removed, []);

  const added = stamp(putPlace(before, { id: "b", name: "Bäckerei", place: place("4") }));
  assert.equal(added.saved.places[1].updatedAt, T);

  const moved = stamp(setSlot(before, "home", place("9", 52.51)));
  assert.equal(moved.saved.home!.updatedAt, T);

  assert.deepEqual(stamp(removePlace(before, "a")).removed, ["place:a"]);
  assert.deepEqual(stamp(removePlace(before, "home")).removed, ["place:home"]);
  // A list gone: its places stay, out of it, so they changed too.
  const noList = stamp(removeList(before, "l1"));
  assert.deepEqual(noList.removed, ["list:l1"]);
  assert.equal(noList.saved.places[0].updatedAt, T);
  // A new icon for the list: the list changed.
  assert.equal(stamp(putList(before, { id: "l1", name: "Coffee", icon: "🍵" })).saved.lists[0].updatedAt, T);

  const shown = stamp(showSlot(before, "gym", true));
  assert.equal(shown.saved.shownUpdatedAt, T);
  assert.equal("shownUpdatedAt" in stamp(putPlace(before, { ...before.places[0], name: "X" })).saved, false);

  // A change of nothing: nothing stamped, nothing removed.
  assert.deepEqual(stamp(structuredClone(before)), { saved: before, removed: [] });
});

test("trips: marking one as a work trip, or not, keeps when", () => {
  const records = [trip("t1"), trip("t2")];
  const marked = markWork(records, "t1", true, T);
  assert.equal(marked[0].work, true);
  assert.equal(marked[0].workAt, T);
  assert.equal("workAt" in marked[1], false);
  const unmarked = markWork(marked, "t1", false, T + 1000);
  assert.equal("work" in unmarked[0], false);
  assert.equal(unmarked[0].workAt, T + 1000);
  // Already so: unchanged, the same record.
  assert.equal(markWork(marked, "t1", true, T + 2000)[0], marked[0]);
});

test("saving unchanged editor values preserves the last change time for places and lists", () => {
  const before = parseSavedPlaces({
    ...OLD_PLACES,
    home: { ...OLD_PLACES.home, updatedAt: T },
    places: [{ ...OLD_PLACES.places[0], updatedAt: T }],
    lists: [{ ...OLD_PLACES.lists[0], updatedAt: T }],
  })!;
  // The forms submit their fields, without sync's metadata.
  let next = putPlace(before, { ...OLD_PLACES.home });
  next = putPlace(next, { ...OLD_PLACES.places[0] });
  next = putList(next, { ...OLD_PLACES.lists[0] });
  assert.deepEqual(stampPlaces(before, next, T + 1), { saved: before, removed: [] });
});
