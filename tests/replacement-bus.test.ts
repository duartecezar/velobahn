// The replacement bus (v0.7.1): a bus named like our S-Bahn line, with the BVG's hint code EV,
// within five minutes of our train, when our train itself isn't on the board. A bus is never our
// train. Made-up departures at public stations.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Leg } from "../lib/contract";
import { bannerSpoken, noticesKey, noticesOfCheck, replacementText, replacementTitle } from "../lib/train-notices";
import { boardCheck, findOurTrain, replacementBusOf, type BvgDeparture } from "../lib/train-status";

const T = Date.parse("2027-01-09T09:02:00Z");
const at = (min: number) => new Date(T + min * 60_000).toISOString();
const EV = { type: "hint", code: "EV", text: "Train replacement bus" };
const FK = { type: "hint", code: "FK", text: "Bicycle conveyance" };
const bus = (line: string, min: number, remarks: unknown[] = [EV], direction = "S Halensee (Berlin)"): BvgDeparture => ({
  line: { name: line, product: "bus" },
  direction,
  plannedWhen: at(min),
  platform: null,
  remarks,
});
const train = (line: string, min: number): BvgDeparture => ({
  line: { name: line, product: "suburban" },
  direction: `Ringbahn ${line}`,
  plannedWhen: at(min),
  platform: "2",
  plannedPlatform: "2",
  remarks: [FK],
});
const S42 = { line: "S42", plannedMs: T, headsign: "Ringbahn S42", product: "suburban" };

test("a bus of our line with the EV hint, within five minutes either side, replaces our train", () => {
  assert.equal(replacementBusOf([bus("S42", -2)], S42), true);
  assert.equal(replacementBusOf([bus("S 42", 5)], S42), true, "spacing aside");
  assert.equal(replacementBusOf([bus("S42", -5)], S42), true);
  assert.equal(replacementBusOf([bus("S42", 6)], S42), false, "too far from our minute");
  assert.equal(replacementBusOf([bus("S41", 0)], S42), false, "another line's bus");
  assert.equal(replacementBusOf([bus("M45", 0)], S42), false);
});

test("only the EV hint makes a bus a replacement: no hint, another hint, or a warning are not", () => {
  assert.equal(replacementBusOf([bus("S42", 0, [])], S42), false);
  assert.equal(replacementBusOf([bus("S42", 0, [FK])], S42), false);
  assert.equal(replacementBusOf([bus("S42", 0, [{ type: "warning", code: "EV", summary: "x" }])], S42), false);
  assert.equal(replacementBusOf([{ ...bus("S42", 0), remarks: "EV" }], S42), false);
  assert.equal(replacementBusOf([{ ...train("S42", 0), remarks: [EV] }], S42), false, "a train with the hint is not a bus");
});

test("a bus is never our train: given our product, findOurTrain passes over it, even at our minute and our way", () => {
  const board = [bus("S42", 0, [EV], "Ringbahn S42")];
  assert.equal(findOurTrain(board, S42), null);
  assert.equal(findOurTrain(board, { ...S42, headsign: undefined }), null);
  // A bus leg (Transitous' own bus) still finds its bus.
  assert.ok(findOurTrain(board, { ...S42, product: "bus" }));
  // A departure that doesn't say its product counts, as before.
  assert.ok(findOurTrain([{ ...train("S42", 0), line: { name: "S42" } }], S42));
});

test("boardCheck: our train first; then the replacement bus; else unknown", () => {
  assert.deepEqual(boardCheck([train("S42", 0), bus("S42", 0)], S42), { status: "running", platform: "2" });
  assert.deepEqual(boardCheck([{ ...train("S42", 0), cancelled: true }, bus("S42", 1)], S42), { status: "cancelled", platform: "2" });
  assert.deepEqual(boardCheck([train("S41", 0), bus("S42", -2)], S42), { status: "unknown", replacementBus: true });
  assert.deepEqual(boardCheck([train("S41", 0)], S42), { status: "unknown" });
  assert.deepEqual(boardCheck([], S42), { status: "unknown" });
});

const leg = { mode: "TRANSIT", lineName: "S42", from: { name: "S Westend", lat: 52.51814, lon: 13.28476 } } as Leg;

test("the replacement bus's words: banner, card and what the phone says", () => {
  assert.equal(replacementTitle(leg), "Replacement bus instead of the S42.");
  assert.equal(replacementText(leg), "Replacement bus instead of the S42. Bikes may not be allowed.");
  assert.equal(bannerSpoken({ leg, notices: [], replacementBus: true }), "Replacement bus instead of the S42.");
  assert.equal(bannerSpoken({ leg, notices: [{ summary: "s", text: "t" }] }), "Notice for the S42. Details on the screen.");
});

test("noticesOfCheck: the bus, the notices, or nothing; the bus has its own key", () => {
  assert.deepEqual(noticesOfCheck(leg, { status: "unknown", replacementBus: true }), { leg, notices: [], replacementBus: true });
  const notices = [{ id: "1", summary: "s", text: "t" }];
  assert.deepEqual(noticesOfCheck(leg, { status: "running", notices }), { leg, notices });
  assert.equal(noticesOfCheck(leg, { status: "running" }), null);
  assert.equal(noticesOfCheck(leg, { status: "running", notices: [] }), null);
  assert.notEqual(noticesKey("S42@09:02", [], true), noticesKey("S42@09:02", []));
});
