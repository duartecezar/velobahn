// Small geometry helpers on [lon, lat] points (GeoJSON order).

export type LonLat = [number, number];

const EARTH_RADIUS_M = 6_371_000;
const toRad = (deg: number) => (deg * Math.PI) / 180;

export function distanceM(a: LonLat, b: LonLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Compass bearing from a to b, 0–360°. */
export function bearingDeg(a: LonLat, b: LonLat): number {
  const y = Math.sin(toRad(b[0] - a[0])) * Math.cos(toRad(b[1]));
  const x =
    Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) -
    Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(toRad(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Distance from the start of the line to each of its points. */
export function cumulativeDistances(line: LonLat[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + distanceM(line[i - 1], line[i]));
  return out;
}

export function nearestIndex(line: LonLat[], p: LonLat): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < line.length; i++) {
    const d = distanceM(line[i], p);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

/**
 * Project p onto the line. Returns the closest point on the line, how far along
 * the line it is and how far p is from it. Uses a local flat approximation, fine at city scale.
 */
export function projectOnLine(
  line: LonLat[],
  cumulative: number[],
  p: LonLat,
): { alongM: number; offsetM: number; point: LonLat } {
  if (line.length === 1) return { alongM: 0, offsetM: distanceM(line[0], p), point: line[0] };
  const kx = Math.cos(toRad(p[1])) * 111_320;
  const ky = 110_540;
  let best = { alongM: 0, offsetM: Infinity, point: line[0] };
  for (let i = 0; i < line.length - 1; i++) {
    const ax = (line[i][0] - p[0]) * kx;
    const ay = (line[i][1] - p[1]) * ky;
    const bx = (line[i + 1][0] - p[0]) * kx;
    const by = (line[i + 1][1] - p[1]) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const offsetM = Math.hypot(cx, cy);
    if (offsetM < best.offsetM) {
      best = {
        alongM: cumulative[i] + t * (cumulative[i + 1] - cumulative[i]),
        offsetM,
        point: [p[0] + cx / kx, p[1] + cy / ky],
      };
    }
  }
  return best;
}

/** The point `distance` metres before (negative) or after (positive) index i along the line. */
export function pointAway(line: LonLat[], i: number, distance: number): LonLat {
  const dir = Math.sign(distance);
  let left = Math.abs(distance);
  let j = i;
  while (left > 0) {
    const k = j + dir;
    if (k < 0 || k >= line.length) break;
    left -= distanceM(line[j], line[k]);
    j = k;
  }
  return line[j];
}

/**
 * Turn at index i of the line, as a MOTIS-style direction name. Compares the
 * heading ~20 m before the point with the heading ~20 m after it.
 */
export function turnAt(line: LonLat[], i: number): string {
  const before = pointAway(line, i, -20);
  const after = pointAway(line, i, 20);
  if (before === line[i] || after === line[i]) return "CONTINUE";
  const angle = ((bearingDeg(line[i], after) - bearingDeg(before, line[i]) + 540) % 360) - 180;
  const a = Math.abs(angle);
  const side = angle < 0 ? "LEFT" : "RIGHT";
  if (a < 30) return "CONTINUE";
  if (a < 60) return `SLIGHTLY_${side}`;
  if (a < 135) return side;
  return `HARD_${side}`;
}
