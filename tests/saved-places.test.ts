// Fixed places beyond Home and Work: off until switched on, and kept while off.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Place } from "../lib/contract";
import {
  activeSlots,
  allSaved,
  iconOf,
  NO_SAVED_PLACES,
  parseSavedPlaces,
  putPlace,
  removePlace,
  setSlot,
  showSlot,
} from "../lib/saved-places";

// Made-up places.
const place = (id: string, name: string): Place => ({ id, kind: "address", name, lat: 52.5, lon: 13.4 });

test("School and Gym are off by default: only Home and Work", () => {
  assert.deepEqual(activeSlots(NO_SAVED_PLACES), ["home", "work"]);
});

test("switched on, a fixed place works like Home: listed after Work, with its own icon", () => {
  let saved = setSlot(NO_SAVED_PLACES, "home", place("h", "Teststraße 1"));
  saved = showSlot(saved, "gym", true);
  saved = setSlot(saved, "gym", place("g", "Beispielweg 2"));
  assert.deepEqual(activeSlots(saved), ["home", "work", "gym"]);
  assert.deepEqual(
    allSaved(saved).map((e) => e.name),
    ["Home", "Gym"],
  );
  assert.equal(iconOf(saved.gym!, saved), "🏋️");
  // The name stays the slot's, as for Home.
  assert.equal(putPlace(saved, { ...saved.gym!, name: "Anything" }).gym?.name, "Gym");
});

test("switched off, a fixed place hides but keeps its address for when it comes back", () => {
  let saved = showSlot(NO_SAVED_PLACES, "school", true);
  saved = setSlot(saved, "school", place("s", "Musterallee 3"));
  saved = showSlot(saved, "school", false);
  assert.deepEqual(activeSlots(saved), ["home", "work"]);
  assert.deepEqual(allSaved(saved), []);
  saved = showSlot(saved, "school", true);
  assert.equal(allSaved(saved)[0]?.place.name, "Musterallee 3");
});

test("both switched on keep a fixed order, whatever order they were switched on in", () => {
  const saved = showSlot(showSlot(NO_SAVED_PLACES, "gym", true), "school", true);
  assert.deepEqual(activeSlots(saved), ["home", "work", "school", "gym"]);
});

test("delete clears a fixed place's address; stored data reads back, damaged switches dropped", () => {
  let saved = showSlot(NO_SAVED_PLACES, "gym", true);
  saved = setSlot(saved, "gym", place("g", "Beispielweg 2"));
  assert.equal(removePlace(saved, "gym").gym, undefined);
  const back = parseSavedPlaces(JSON.parse(JSON.stringify({ ...saved, shownSlots: ["gym", "pool", 3] })));
  assert.deepEqual(back?.shownSlots, ["gym"]);
  assert.equal(back?.gym?.place.name, "Beispielweg 2");
});
