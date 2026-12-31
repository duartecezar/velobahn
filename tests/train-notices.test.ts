// The BVG's notices for the rider's train (lib/train-notices.ts, v0.7.0): which remarks become
// notices, how they are cleaned, merged and checked again on the phone, and the banner's words.
// Made-up remarks; the recorded boards are tests/regressions/FEAT-001…003.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Leg } from "../lib/contract";
import {
  cleanText,
  legNotices,
  MAX_NOTICES,
  NOTICE_MAX_CHARS,
  noticesKey,
  noticesOf,
  noticeSpoken,
  noticeTitle,
  readNotices,
  updatedText,
  type BvgRemark,
} from "../lib/train-notices";

const PLANNED = Date.parse("2027-01-12T08:00:00Z");
const warning = (o: Partial<BvgRemark> = {}): BvgRemark => ({
  id: "1",
  type: "warning",
  summary: "Stop not served",
  text: "S41: the train does not stop at Musterplatz.",
  products: { suburban: true },
  validFrom: "2027-01-11T00:00:00+01:00",
  validUntil: "2027-01-18T23:59:00+01:00",
  modified: "2027-01-10T09:00:00+01:00",
  ...o,
});

test("only warnings for our kind of train become notices; hints and status notes never do", () => {
  const remarks = [
    { type: "hint", code: "FK", text: "Bicycle conveyance" },
    { type: "hint", code: "EV", text: "Train replacement bus" },
    { type: "status", text: "Cancelled" },
    // Even when they name our kind of train.
    { type: "hint", code: "FK", text: "Bicycle conveyance", products: { suburban: true } },
    { type: "status", summary: "Delay", text: "Delayed", products: { suburban: true } },
    warning({ id: "2", products: { bus: true }, summary: "Buses only" }),
    warning({ id: "3", products: null, summary: "No products" }),
    warning(),
  ];
  assert.deepEqual(noticesOf(remarks, "suburban", PLANNED).map((n) => n.summary), ["Stop not served"]);
  assert.deepEqual(noticesOf(undefined, "suburban", PLANNED), []);
  assert.deepEqual(noticesOf("nope", "suburban", PLANNED), []);
});

test("a warning counts when it is in force at the train's planned departure", () => {
  const at = (iso: string) => noticesOf([warning()], "suburban", Date.parse(iso)).length;
  assert.equal(at("2027-01-10T22:59:00Z"), 0, "before it starts");
  assert.equal(at("2027-01-10T23:00:00Z"), 1, "from its first minute");
  assert.equal(at("2027-01-18T22:59:00Z"), 1, "to its last minute");
  assert.equal(at("2027-01-18T23:00:00Z"), 0, "after it ends");
  const open = noticesOf([warning({ validFrom: null, validUntil: undefined })], "suburban", PLANNED);
  assert.equal(open.length, 1, "no dates: always in force");
});

test("text: no HTML, entities read, one line, cut to 280 characters", () => {
  assert.equal(cleanText("S41:<br/>Construction&nbsp;work  <b>between</b>\n A &amp; B"), "S41: Construction work between A & B");
  const long = cleanText("x".repeat(400));
  assert.equal(long.length, NOTICE_MAX_CHARS);
  assert.ok(long.endsWith("…"));
  const [notice] = noticesOf([warning({ summary: "", text: "<p>Only a text</p>" })], "suburban", PLANNED);
  assert.equal(notice.summary, "Only a text", "no summary: the text's start");
  assert.equal(notice.text, "Only a text");
  assert.deepEqual(noticesOf([warning({ summary: " ", text: "<br>" })], "suburban", PLANNED), [], "nothing to say");
});

test("one notice per id, then per summary, the latest change kept; at most two, the latest first", () => {
  const remarks = [
    warning({ id: "10", summary: "No Stop: Musterplatz", text: "Old wording", modified: "2027-01-02T10:00:00+01:00" }),
    warning({ id: "11", summary: "No stop:  musterplatz", text: "New wording", modified: "2027-01-03T10:00:00+01:00" }),
    warning({ id: "11", summary: "Same id again", modified: "2027-01-01T10:00:00+01:00" }),
    warning({ id: "12", summary: "Platform closed", modified: "2027-01-04T10:00:00+01:00" }),
    warning({ id: "13", summary: "Third one", modified: "2026-12-01T10:00:00+01:00" }),
  ];
  const notices = noticesOf(remarks, "suburban", PLANNED);
  assert.equal(MAX_NOTICES, 2);
  assert.deepEqual(notices.map((n) => [n.id, n.summary, n.text]), [
    ["12", "Platform closed", "S41: the train does not stop at Musterplatz."],
    ["11", "No stop: musterplatz", "New wording"],
  ]);
  assert.equal(notices[0].modified, "2027-01-04T09:00:00.000Z");
});

test("on the phone, the server's notices are checked again: anything else is dropped", () => {
  assert.deepEqual(readNotices(undefined), []);
  assert.deepEqual(
    readNotices([
      { id: "1", summary: "Stop not served", text: "Long text", modified: "2027-01-10T08:00:00.000Z" },
      { summary: "No text", modified: "yesterday" },
      { summary: 3 },
    ]),
    [
      { id: "1", summary: "Stop not served", text: "Long text", modified: "2027-01-10T08:00:00.000Z" },
      { summary: "No text", text: "No text" },
    ],
  );
  assert.equal(readNotices([{ summary: "a" }, { summary: "b" }, { summary: "c" }]).length, 2);
  assert.deepEqual(readNotices([{ summary: "x".repeat(NOTICE_MAX_CHARS + 1) }]), []);
});

const leg = { mode: "TRANSIT", lineName: "S41", from: { name: "S Westend (Berlin)", lat: 52.5182, lon: 13.284 } } as Leg;

test("the banner's words, and the phone never speaks the operator's text", () => {
  assert.equal(noticeTitle(leg), "Notice for the S41 at S Westend");
  assert.equal(noticeSpoken(leg), "Notice for the S41. Details on the screen.");
  // 00:30 in Berlin on 1 Dec is still 30 Nov in UTC.
  assert.equal(updatedText({ summary: "s", text: "t", modified: "2026-11-30T23:30:00.000Z" }), "Updated 1 Dec");
  assert.equal(updatedText({ summary: "s", text: "t" }), null);
});

test("a train's notices have one key: the same ones for the same train are shown once", () => {
  const a = noticesKey("S41@08:00", [{ id: "1", summary: "s", text: "t" }]);
  assert.equal(a, noticesKey("S41@08:00", [{ id: "1", summary: "other words", text: "t" }]));
  assert.notEqual(a, noticesKey("S41@08:10", [{ id: "1", summary: "s", text: "t" }]));
  assert.notEqual(a, noticesKey("S41@08:00", [{ id: "2", summary: "s", text: "t" }]));
});

test("a card's notices: Transitous' alerts first, then the BVG's texts not already there", () => {
  assert.deepEqual(legNotices(undefined, undefined), []);
  assert.deepEqual(
    legNotices(["Construction work: S41 does not stop at Musterplatz."], [
      { summary: "No stop", text: "Construction work: S41 does not stop at  Musterplatz" },
      { summary: "Lift", text: "Elevator to platform 2 out of service." },
    ]),
    ["Construction work: S41 does not stop at Musterplatz.", "Elevator to platform 2 out of service."],
  );
});
