// What trip mode tells a screen reader (lib/trip-announce.ts): one sentence per event, never again
// for the same event, never for a new distance; "Trip paused." once and the instruction again on
// resume; nothing from a hidden page; a moved platform said on its own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { onTrainText, PAUSED_TEXT, sentence, takeTrainText, TripAnnouncer } from "../lib/trip-announce";

const on = { paused: false, visible: true };

test("an event is said once, however often the banner changes", () => {
  const a = new TripAnnouncer();
  const turn = { key: "ride:0:0:2:near", text: "Turn right onto Schadowstraße." };
  assert.equal(a.next(turn, on), "Turn right onto Schadowstraße.");
  assert.equal(a.next(turn, on), null);
  assert.equal(a.next({ ...turn }, on), null);
  assert.equal(a.next({ key: "ride:0:0:3:near", text: "Turn left onto Unter den Linden." }, on), "Turn left onto Unter den Linden.");
});

test("a far 'Continue' after its turn was said stays quiet", () => {
  const a = new TripAnnouncer();
  assert.equal(a.next({ key: "ride:0:0:2:far", text: "Continue on Invalidenstraße." }, on), "Continue on Invalidenstraße.");
  assert.equal(a.next({ key: "ride:0:0:2:near", text: "Turn right onto Schadowstraße." }, on), "Turn right onto Schadowstraße.");
  // The GPS jumps back beyond 1 km: the turn is latched.
  assert.equal(a.next({ key: "ride:0:0:2:far", text: "Continue on Invalidenstraße.", skipIf: ["ride:0:0:2:near"] }, on), null);
});

test("paused: 'Trip paused.' once, then the current instruction again on resume", () => {
  const a = new TripAnnouncer();
  const wait = { key: "wait:S7#0:3", text: "Take the S7 towards Potsdam Hbf. Platform 3." };
  assert.equal(a.next(wait, on), wait.text);
  assert.equal(a.next(wait, { paused: true, visible: true }), PAUSED_TEXT);
  assert.equal(a.next(wait, { paused: true, visible: true }), null);
  assert.equal(a.next(wait, on), wait.text);
  assert.equal(a.next(wait, on), null);
});

test("a hidden page says nothing, and says the instruction once it is seen again", () => {
  const a = new TripAnnouncer();
  const off = { key: "train:S3#0:next", text: "Get off at the next station, Ostkreuz." };
  assert.equal(a.next(off, { paused: false, visible: false }), null);
  assert.equal(a.next(off, on), off.text);
});

test("a platform moved during the same wait is said on its own", () => {
  const a = new TripAnnouncer();
  assert.equal(a.next({ key: "wait:S7#0:3", text: "Take the S7. Platform 3." }, on), "Take the S7. Platform 3.");
  const moved = { key: "wait:S7#0:4", text: "Take the S7. Platform changed to 4.", ifSeenPrefix: { prefix: "wait:S7#0:", text: "Platform changed to 4." } };
  assert.equal(a.next(moved, on), "Platform changed to 4.");
});

test("'New route.' with the new instruction, which then isn't said again", () => {
  const a = new TripAnnouncer();
  assert.equal(
    a.next({ key: "found:1", text: "New route. Turn left onto Torstraße.", also: ["ride:1:0:1:near"] }, on),
    "New route. Turn left onto Torstraße.",
  );
  assert.equal(a.next({ key: "ride:1:0:1:near", text: "Turn left onto Torstraße." }, on), null);
});

test("the sentences", () => {
  assert.equal(takeTrainText("S7", "Potsdam Hbf", "3", "Board at the back"), "Take the S7 towards Potsdam Hbf. Platform 3. Board at the back.");
  assert.equal(takeTrainText(undefined, undefined, null, null), "Take the train.");
  assert.equal(onTrainText("Ostkreuz", 3), "Get off at Ostkreuz. 3 stops left.");
  assert.equal(onTrainText("Ostkreuz", 1), "Get off at Ostkreuz. 1 stop left.");
  assert.equal(onTrainText("Ostkreuz", null), "Get off at Ostkreuz.");
  assert.equal(sentence("Turn right onto Schadowstraße"), "Turn right onto Schadowstraße.");
  assert.equal(sentence("Get off now, Ostkreuz."), "Get off now, Ostkreuz.");
});
