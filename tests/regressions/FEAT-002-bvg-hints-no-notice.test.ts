// FEAT-002 (v0.7.0): hints are never notices. On 30 Dec 2026 every S-Bahn departure at
// S+U Gesundbrunnen carried the hint "Bicycle conveyance" (code FK) and nothing else (fixture
// bvg-board-gesundbrunnen-sbahn-2026-12-30): no notice, the check otherwise as before.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOnBoard } from "./bvg-replay";

test("FEAT-002: a board with only 'Bicycle conveyance' hints gives no notice", async (t) => {
  for (const [line, time, headsign] of [
    ["S41", "2026-12-30T10:00:00Z", "Ringbahn S41"],
    ["S2", "2026-12-30T10:00:00Z", "Lichtenrade"],
    ["S25", "2026-12-30T10:01:00Z", "Hennigsdorf"],
  ]) {
    const { check } = await checkOnBoard(t, "bvg-board-gesundbrunnen-sbahn-2026-12-30", {
      station: "S+U Gesundbrunnen",
      line,
      time,
      headsign,
      product: "suburban",
    });
    assert.equal(check.status, "running", line);
    assert.equal(check.notices, undefined, line);
  }
});
