import assert from "node:assert/strict";
import { test } from "node:test";
import { formatClock, fromBerlinInput, toLocalInputValue } from "../lib/format";

test("planner input and station clocks use Berlin time in summer and winter", () => {
  for (const [time, local] of [["2026-07-14T23:30:00Z", "2026-07-15T01:30"], ["2026-12-14T23:30:00Z", "2026-12-15T00:30"]]) {
    assert.equal(formatClock(time), local.slice(-5));
    assert.equal(toLocalInputValue(new Date(time)), local);
    assert.equal(fromBerlinInput(local).getTime(), Date.parse(time));
  }
  assert.ok(Number.isNaN(fromBerlinInput("2026-03-29T02:30").getTime()));
  assert.equal(fromBerlinInput("2026-10-25T02:30").getTime(), Date.parse("2026-10-25T00:30:00Z"));
});
