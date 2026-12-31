// FEAT-003 (v0.7.0): the hint "Train replacement bus" (code EV) is not a notice in v0.7.0; saying
// so is v0.7.1's. Recorded at S Westend for Sat 9 Jan 2027 10:00, the Ring closed to S Halensee
// (fixture bvg-board-westend-bus-2027-01-09): the S42 there is a bus with that hint.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOnBoard } from "./bvg-replay";

test("FEAT-003: the S42 replacement bus, with its 'Train replacement bus' hint, gives no notice", async (t) => {
  for (const time of ["2027-01-09T09:00:00Z", "2027-01-09T09:05:00Z", "2027-01-09T09:10:00Z"]) {
    const { check } = await checkOnBoard(t, "bvg-board-westend-bus-2027-01-09", {
      station: "S Westend",
      line: "S42",
      time,
      headsign: "S Halensee",
      product: "bus",
    });
    assert.equal(check.status, "running", time);
    assert.equal(check.notices, undefined, time);
  }
});
