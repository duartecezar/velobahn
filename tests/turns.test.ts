// Turn instructions (owner, 2026-11-30): no "turn left", "turn right" where the route only moves from
// the road onto the cycle track beside it; a U-turn across a street's two carriageways said as one;
// the train line drawn along the track without its jogs out to each stop. Made-up shapes.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Step } from "../lib/contract";
import { readBrouter } from "../lib/fewer-cobbles";
import { cumulativeDistances, projectOnLine, turnAt, withoutStopJogs, type LonLat } from "../lib/geo";
import { mapSteps } from "../lib/server/steps";
import { isJog, withoutJogs, withUTurns } from "../lib/turns";

// Metres east (x) and north (y) of a point in Berlin.
const O: LonLat = [13.45, 52.5];
const m = (x: number, y: number): LonLat => [O[0] + x / (111_320 * Math.cos((O[1] * Math.PI) / 180)), O[1] + y / 110_540];
const step = (direction: string, at: LonLat, distanceM = 0, streetName = ""): Step => ({ direction, streetName, distanceM, at });
const alongOf = (line: LonLat[], p: LonLat) => projectOnLine(line, cumulativeDistances(line), p).alongM;

// North 200 m on the road, 8 m to the right onto the cycle track over 6 m, north again.
const JOG = [m(0, 0), m(0, 200), m(8, 206), m(8, 400)];
// North 200 m, then a real right turn east.
const TURN = [m(0, 0), m(0, 200), m(200, 200)];
// North 200 m, right for 30 m to a parallel street, north again: a street further away is a real move.
const OVER = [m(0, 0), m(0, 200), m(30, 200), m(30, 400)];

test("a step sideways onto the cycle track and on along the same heading is no turn; a real turn is", () => {
  assert.equal(isJog(JOG, 200), true);
  assert.equal(isJog(JOG, alongOf(JOG, m(8, 206))), true, "nor is the step back to the heading");
  assert.equal(isJog(TURN, 200), false);
  assert.equal(isJog(OVER, 200), false, "30 m to the side");
  assert.equal(isJog(OVER, alongOf(OVER, m(30, 200))), false);
  const jogged = withoutJogs([step("DEPART", m(0, 0), 200, "Musterstraße"), step("SLIGHTLY_RIGHT", m(0, 200), 200, "Musterstraße")], JOG);
  assert.deepEqual(
    jogged.map((s) => [s.direction, s.distanceM]),
    [["DEPART", 400]],
    "merged into the instruction before: Continue",
  );
  const turned = withoutJogs([step("DEPART", m(0, 0), 200), step("RIGHT", m(0, 200), 200)], TURN);
  assert.deepEqual(
    turned.map((s) => s.direction),
    ["DEPART", "RIGHT"],
  );
});

test("a jog of two prompts, left then right a few metres on, goes away whole", () => {
  // Left 6 m onto a track beside the road over 8 m, then on north.
  const line = [m(0, 0), m(0, 150), m(-6, 158), m(-6, 400)];
  const steps = [step("DEPART", m(0, 0), 150), step("LEFT", m(0, 150), 10), step("RIGHT", m(-6, 158), 240)];
  assert.deepEqual(
    withoutJogs(steps, line).map((s) => [s.direction, s.distanceM]),
    [["DEPART", 400]],
  );
});

// A dual carriageway: south on the west carriageway, across 25 m at the junction, north on the east one.
const DUAL = [m(0, 300), m(0, 0), m(25, 0), m(25, 300), m(25, 900)];

test("two turns across a street's carriageways are one U-turn; the shape says U-turn too", () => {
  assert.equal(turnAt([m(0, 100), m(0, 0), m(1, 100)], 1), "UTURN_LEFT");
  const steps = [step("DEPART", DUAL[0], 300, "Karl-Marx-Allee"), step("LEFT", DUAL[1], 25), step("LEFT", DUAL[2], 900, "Karl-Marx-Allee")];
  const merged = withUTurns(steps, DUAL);
  assert.deepEqual(
    merged.map((s) => [s.direction, s.streetName, s.distanceM]),
    [
      ["DEPART", "Karl-Marx-Allee", 300],
      ["UTURN_LEFT", "Karl-Marx-Allee", 925],
    ],
  );
  // Two lefts round a block, 100 m apart, stay two lefts.
  const block = [m(0, 300), m(0, 0), m(100, 0), m(100, 300)];
  assert.equal(withUTurns([step("DEPART", block[0], 300), step("LEFT", block[1], 100), step("LEFT", block[2], 300)], block).length, 3);
});

/** Google's polyline encoding, for MOTIS-shaped steps. */
function encode(points: LonLat[], precision = 6): string {
  const factor = 10 ** precision;
  let out = "";
  let lat = 0;
  let lon = 0;
  const value = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
  };
  for (const [x, y] of points) {
    const [la, lo] = [Math.round(y * factor), Math.round(x * factor)];
    value(la - lat);
    value(lo - lon);
    [lat, lon] = [la, lo];
  }
  return out;
}
const motis = (streetName: string, from: LonLat, to: LonLat, distance: number) => ({
  relativeDirection: "CONTINUE",
  streetName,
  distance,
  polyline: { points: encode([from, to]), precision: 6 },
});

test("Transitous: a U-turn onto the other carriageway of the same street is said, not merged away (print 02)", () => {
  // Transitous says CONTINUE for every piece; the same name on both carriageways merged them into one.
  const raw = [
    motis("Karl-Marx-Allee", DUAL[0], DUAL[1], 300),
    motis("", DUAL[1], DUAL[2], 25),
    motis("Karl-Marx-Allee", DUAL[2], DUAL[3], 300),
    motis("Karl-Marx-Allee", DUAL[3], DUAL[4], 600),
  ];
  const { steps } = mapSteps(raw, DUAL)!;
  assert.deepEqual(
    steps.map((s) => [s.direction, s.streetName]),
    [
      ["DEPART", "Karl-Marx-Allee"],
      ["UTURN_LEFT", "Karl-Marx-Allee"],
    ],
  );
  assert.ok(Math.abs(steps[1].distanceM - 925) <= 1);
  // A street running straight on under one name stays one instruction.
  const straight = [m(0, 0), m(0, 300), m(0, 600)];
  assert.equal(mapSteps([motis("Musterstraße", straight[0], straight[1], 300), motis("Musterstraße", straight[1], straight[2], 300)], straight)!.steps.length, 1);
});

test("Transitous: the move onto a cycle track beside the road gives no prompt", () => {
  const raw = [motis("Musterstraße", JOG[0], JOG[1], 200), motis("", JOG[1], JOG[2], 10), motis("Musterstraße", JOG[2], JOG[3], 194)];
  assert.deepEqual(
    mapSteps(raw, JOG)!.steps.map((s) => s.direction),
    ["DEPART"],
  );
});

test("BRouter: keep left or right, and a roundabout's exit, from its own hints", () => {
  // East 300 m, a fork (keep right onto a road bearing away to the south-east), a roundabout (second exit), north.
  const line = [m(0, 0), m(300, 0), m(500, -75), m(700, -150), m(710, -140), m(710, 300)];
  const answer = {
    features: [
      {
        geometry: { coordinates: line },
        properties: {
          "track-length": "940",
          voicehints: [
            [1, 9, 0, 300, 18],
            [3, 13, 2, 300, 0],
          ],
        },
      },
    ],
  };
  const route = readBrouter(answer)!;
  assert.deepEqual(
    route.steps.map((s) => [s.direction, s.exit ?? null]),
    [
      ["DEPART", null],
      ["KEEP_RIGHT", null],
      ["CIRCLE_COUNTERCLOCKWISE", 2],
    ],
  );
});

test("a train line without its jogs out to each stop, the stops still on it", () => {
  // South along the track; the stop's point 20 m east of it, the shape stepping out to it and back.
  const STOP = m(20, 0);
  const line = [m(0, 600), m(0, 300), m(0, 10), STOP, m(0, -10), m(0, -300), m(0, -600)];
  const clean = withoutStopJogs(line, [STOP]);
  assert.deepEqual(clean, [m(0, 600), m(0, 300), m(0, 10), m(0, -10), m(0, -300), m(0, -600)]);
  const onLine = projectOnLine(clean, cumulativeDistances(clean), STOP);
  assert.ok(Math.abs(onLine.offsetM - 20) < 0.5, "the marker is projected 20 m to the track");
  // The boarding stop at the start, with a short step sideways onto the track.
  const start = [STOP, m(0, -5), m(0, -300), m(0, -600)];
  assert.deepEqual(withoutStopJogs(start, [STOP]), start.slice(1));
  // A stop on a curve, its point on the track: the curve stays.
  const curve = Array.from({ length: 13 }, (_, i) => m(400 * Math.sin((i * Math.PI) / 24), 400 * Math.cos((i * Math.PI) / 24)));
  assert.deepEqual(withoutStopJogs(curve, [curve[6]]), curve);
});

test("Transitous: short same-name corners survive until U-turn merging", () => {
  const line = [m(0, 300), m(0, 0), m(10, 0), m(10, 300)];
  const raw = line.slice(0, -1).map((from, i) => motis("Musterstraße", from, line[i + 1], i === 1 ? 10 : 300));
  const steps = mapSteps(raw, line)!.steps;
  assert.deepEqual(steps.map((s) => s.direction), ["DEPART", "UTURN_LEFT"]);
  assert.equal(steps[0].distanceM, 300);
  assert.equal(steps[1].distanceM, 310);
});

test("Transitous: two short corners onto a different street keep the first real turn", () => {
  const line = [m(0, 0), m(0, 200), m(18, 200), m(18, 400)];
  const raw = [motis("Musterstraße", line[0], line[1], 200), motis("Querweg", line[1], line[2], 18), motis("Beispielweg", line[2], line[3], 200)];
  assert.deepEqual(mapSteps(raw, line)!.steps.map((s) => s.direction), ["DEPART", "RIGHT", "LEFT"]);
});

test("explicit fork instructions survive even when the shape looks like a cycle-track jog", () => {
  for (const direction of ["KEEP_LEFT", "KEEP_RIGHT"]) {
    const steps = [step("DEPART", JOG[0], 200), step(direction, JOG[1], 200)];
    assert.deepEqual(withoutJogs(steps, JOG), steps);
  }
});

test("stop-jog cutting keeps a real bend and the order of nearby stops", () => {
  const bend = [m(0, 200), m(0, 40), m(0, 0), m(40, 0), m(200, 0)];
  assert.deepEqual(withoutStopJogs(bend, [bend[2]]), bend);
  const first = m(20, 0);
  const second = m(-20, -100);
  const line = [m(0, 300), m(0, 10), first, m(0, -10), m(0, -90), second, m(0, -110), m(0, -300)];
  const clean = withoutStopJogs(line, [first, second]);
  assert.ok(clean.length < line.length);
  const distances = [first, second].map((stop) => projectOnLine(clean, cumulativeDistances(clean), stop).alongM);
  assert.ok(distances[0] < distances[1]);
  assert.ok(Math.abs(distances[1] - distances[0] - 100) < 1);
});
