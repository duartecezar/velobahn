// FEAT-004 (v0.7.1): during works a bus replaces the S-Bahn, and the BVG's board shows it under the
// line's name with the hint "Train replacement bus" (code EV). Recorded at S Westend for Sat 9 Jan
// 2027 around 10:00, S-Bahn and buses asked together as the server now asks them, the Ring closed
// to S Halensee (fixture bvg-board-westend-sbahn-bus-2027-01-09): S42 buses at 09:55, 10:00 and
// 10:05, the S41 train at 10:02 from platform 2, and M45 buses with a warning of their own.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkOnBoard } from "./bvg-replay";

const FIXTURE = "bvg-board-westend-sbahn-bus-2027-01-09";
const sbahn = (line: string, time: string, headsign = `Ringbahn ${line}`) => ({ station: "S Westend", line, time, headsign, product: "suburban" });

test("FEAT-004: the S42 replaced by a bus is said so, from the same one request that asks the S-Bahn and the buses", async (t) => {
  const { check, urls } = await checkOnBoard(t, FIXTURE, sbahn("S42", "2027-01-09T09:02:00Z"));
  assert.deepEqual(check, { status: "unknown", replacementBus: true });
  const boards = urls.filter((u) => u.pathname.endsWith("/departures"));
  assert.equal(boards.length, 1, "one board, no call more");
  assert.equal(boards[0].searchParams.get("suburban"), "true");
  assert.equal(boards[0].searchParams.get("bus"), "true");
  assert.equal(boards[0].searchParams.get("remarks"), "true");
});

test("FEAT-004: a replacement bus at our very minute, our way, is never taken for our train: no 'running', no platform", async (t) => {
  const { check } = await checkOnBoard(t, FIXTURE, sbahn("S42", "2027-01-09T09:00:00Z", "S Halensee"));
  assert.equal(check.status, "unknown");
  assert.equal(check.platform, undefined);
  assert.equal(check.replacementBus, true);
});

test("FEAT-004: the S41, a train on the same board, is still checked as before", async (t) => {
  const { check } = await checkOnBoard(t, FIXTURE, sbahn("S41", "2027-01-09T09:02:00Z"));
  assert.deepEqual(check, { status: "running", platform: "2" });
});

test("FEAT-004: no train and no bus of our line around our minute is 'not found', as before", async (t) => {
  for (const q of [sbahn("S42", "2027-01-09T09:15:00Z"), sbahn("S45", "2027-01-09T09:02:00Z")]) {
    const { check } = await checkOnBoard(t, FIXTURE, q);
    assert.deepEqual(check, { status: "unknown" }, `${q.line} ${q.time}`);
  }
});

test("FEAT-004: a U-Bahn's board is asked without the buses, as before", async (t) => {
  const { urls } = await checkOnBoard(t, FIXTURE, { station: "U Kaiserdamm", line: "U2", time: "2027-01-09T09:02:00Z", headsign: "Pankow", product: "subway" });
  const board = urls.find((u) => u.pathname.endsWith("/departures"));
  assert.equal(board?.searchParams.get("subway"), "true");
  assert.equal(board?.searchParams.get("bus"), "false");
});
