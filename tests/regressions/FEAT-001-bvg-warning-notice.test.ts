// FEAT-001 (v0.7.0): the BVG's warning for our train at our stop becomes one notice, its summary
// first and "Updated 1 Dec" from its last change, the text as the operator wrote it. Recorded at
// S Westend for Sat 9 Jan 2027 10:00 (fixture bvg-board-westend-bus-2027-01-09): each M45 carries
// a 20-month-old "No Stop: S Westend" warning, in one copy with German in its English text.
import assert from "node:assert/strict";
import { test } from "node:test";
import { updatedText } from "../../lib/train-notices";
import { checkOnBoard } from "./bvg-replay";

const BOARD = "bvg-board-westend-bus-2027-01-09";

test("FEAT-001: the trip's check asks the BVG for remarks, and our train's warning comes back as one notice", async (t) => {
  const { check, urls } = await checkOnBoard(t, BOARD, {
    station: "S Westend",
    line: "M45",
    time: "2027-01-09T09:01:00Z",
    headsign: "Spandau, Johannesstift",
    product: "bus",
  });
  const board = urls.find((u) => u.pathname.endsWith("/departures"));
  assert.equal(board?.searchParams.get("remarks"), "true");
  assert.equal(check.status, "running");
  assert.equal(check.notices?.length, 1);
  const [notice] = check.notices!;
  assert.equal(notice.id, "276204");
  assert.equal(notice.summary, "No Stop: S Westend");
  assert.match(notice.text, /^Bus M45: Due to a traffic jam the line does not stop at S Westend towards Johannesstift\./);
  assert.equal(updatedText(notice), "Updated 1 Dec");
});

test("FEAT-001: a warning in mixed English and German is kept as written, never translated or dropped", async (t) => {
  const { check } = await checkOnBoard(t, BOARD, {
    station: "S Westend",
    line: "M45",
    time: "2027-01-09T09:04:00Z",
    headsign: "S+U Zoologischer Garten",
    product: "bus",
  });
  assert.equal(check.notices?.length, 1);
  assert.equal(check.notices![0].id, "276093");
  assert.match(check.notices![0].text, /Bitte nutzen Sie alternativ die Haltestelle Sophie-Charlotten-Straße\.$/);
});
