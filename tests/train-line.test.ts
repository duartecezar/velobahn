// Train shapes from Transitous that run back over their own tracks, and how they are cleaned.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bearingDeg, cumulativeDistances, projectOnLine, withoutBacktracks, type LonLat } from "../lib/geo";

// A made-up line going east along one line of latitude: about 68 m per 0.001° of longitude, 11 m per 0.0001° of latitude.
const LAT = 52.5;
const at = (lon: number, dLat = 0): LonLat => [lon, LAT + dLat];
const lengthM = (line: LonLat[]) => cumulativeDistances(line).at(-1)!;
const offM = (line: LonLat[], p: LonLat) => projectOnLine(line, cumulativeDistances(line), p).offsetM;

/** Turns sharper than 100° along the line: a train never makes one. */
function hairpins(line: LonLat[]): number {
  let n = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const turn = Math.abs(((bearingDeg(line[i], line[i + 1]) - bearingDeg(line[i - 1], line[i]) + 540) % 360) - 180);
    if (turn > 100) n++;
  }
  return n;
}

test("a line drawn three times side by side becomes one", () => {
  // As on the Ring: to the stop, back 700 m on the next track, then forward again past the stop.
  const stop = at(13.02);
  const line = [at(13.0), at(13.01), stop, at(13.015, 0.00012), at(13.01, 0.00015), at(13.015, 0.00025), at(13.02, 0.0002), at(13.03, 0.0002), at(13.04)];
  const clean = withoutBacktracks(line, [stop]);
  assert.equal(hairpins(clean), 0);
  // About 2.7 km straight, instead of 4.1 km with the detour.
  assert.ok(lengthM(line) > 3900);
  assert.ok(Math.abs(lengthM(clean) - 2720) < 60, `length ${lengthM(clean)}`);
  assert.ok(offM(clean, stop) < 25);
  assert.deepEqual(clean[0], line[0]);
  assert.deepEqual(clean.at(-1), line.at(-1));
});

test("a zigzag at a stop is straightened", () => {
  // Past the stop by 40 m, back to the stop's point beside the track, then on.
  const stop = at(13.0195, 0.0001);
  const line = [at(13.0), at(13.0201), stop, at(13.03), at(13.04)];
  const clean = withoutBacktracks(line, [stop]);
  assert.equal(hairpins(clean), 0);
  assert.ok(offM(clean, stop) < 20);
});

test("a plain line, curves included, is left as it is", () => {
  const curve = [at(13.0), at(13.01), at(13.018, 0.002), at(13.022, 0.006), at(13.022, 0.012), at(13.03, 0.02)];
  assert.deepEqual(withoutBacktracks(curve, [at(13.01)]), curve);
});

test("a whole loop, like the Ring, is a real journey and stays", () => {
  // A 9 km square that comes back to where it started.
  const loop = [at(13.0), at(13.033), at(13.033, 0.02), at(13.0, 0.02), at(13.0, 0.0001), at(13.01, 0.0001)];
  assert.deepEqual(withoutBacktracks(loop), loop);
});

test("a train that really reverses at a stop keeps its line", () => {
  // In to a terminus, then out again on the next track and away north: cutting would lose the stop.
  const terminus = at(13.02);
  const line = [at(13.0), at(13.01), terminus, at(13.01, 0.0002), at(13.005, 0.0002), at(13.005, 0.01)];
  assert.deepEqual(withoutBacktracks(line, [terminus]), line);
});
