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

/** The closest point to p on the segment a–b: how far along it (0–1) and how far p is from it. Flat approximation, fine at city scale. */
function projectOnSegment(p: LonLat, a: LonLat, b: LonLat): { t: number; offsetM: number; point: LonLat } {
  const kx = Math.cos(toRad(p[1])) * 111_320;
  const ky = 110_540;
  const ax = (a[0] - p[0]) * kx;
  const ay = (a[1] - p[1]) * ky;
  const dx = (b[0] - p[0]) * kx - ax;
  const dy = (b[1] - p[1]) * ky - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return { t, offsetM: Math.hypot(cx, cy), point: [p[0] + cx / kx, p[1] + cy / ky] };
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
  let best = { alongM: 0, offsetM: Infinity, point: line[0] };
  for (let i = 0; i < line.length - 1; i++) {
    const { t, offsetM, point } = projectOnSegment(p, line[i], line[i + 1]);
    if (offsetM < best.offsetM) {
      best = { alongM: cumulative[i] + t * (cumulative[i + 1] - cumulative[i]), offsetM, point };
    }
  }
  return best;
}

/** A train line that comes back this close to a point it passed is going back over its own tracks. */
const BACKTRACK_GAP_M = 40;
/** Only detours up to this long are cut: a whole loop, like the Ring, is a real journey. */
const BACKTRACK_MAX_M = 3000;
/** Getting back costs at least this much more than the gap: on a plain curve, the way along the line is about the gap. */
const BACKTRACK_EXTRA_M = 20;

/**
 * A train line without the stretches where it runs back over its own tracks and
 * forward again. Transitous joins the shape of a trip from one piece per pair of
 * stops, and some pieces start by going back past the station (seen on the Berlin
 * Ring), which draws the line two or three times side by side, or a zigzag at the stop. If a stop would end up away from the line
 * (a train that really reverses there), the line is kept as it is.
 */
export function withoutBacktracks(line: LonLat[], stops: LonLat[] = []): LonLat[] {
  if (line.length < 3) return line;
  const cumulative = cumulativeDistances(line);
  const out: LonLat[] = [line[0]];
  let at = line[0];
  let atM = 0;
  let next = 1;
  while (next < line.length) {
    // The furthest later piece of the line that comes back next to here.
    let cut: { k: number; t: number; point: LonLat } | null = null;
    for (let k = next; k < line.length - 1 && cumulative[k] - atM <= BACKTRACK_MAX_M; k++) {
      const s = projectOnSegment(at, line[k], line[k + 1]);
      const wayM = cumulative[k] + s.t * (cumulative[k + 1] - cumulative[k]) - atM;
      if (s.offsetM <= BACKTRACK_GAP_M && wayM - s.offsetM > BACKTRACK_EXTRA_M) cut = { k, t: s.t, point: s.point };
    }
    if (cut) {
      at = cut.point;
      atM = cumulative[cut.k] + cut.t * (cumulative[cut.k + 1] - cumulative[cut.k]);
      next = cut.k + 1;
    } else {
      at = line[next];
      atM = cumulative[next];
      next += 1;
    }
    out.push(at);
  }
  const outCumulative = cumulativeDistances(out);
  const kept = stops.every(
    (stop) =>
      projectOnLine(out, outCumulative, stop).offsetM <= projectOnLine(line, cumulative, stop).offsetM + BACKTRACK_GAP_M,
  );
  return kept ? out : line;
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

/**
 * The line with fewer points (Douglas–Peucker): every dropped point lies within `toleranceM`
 * of the line that is kept. Ends always stay.
 */
export function simplify(line: LonLat[], toleranceM: number): LonLat[] {
  if (line.length <= 2) return line;
  // Metres on a flat local map: plenty for the size of a city.
  const kx = 111_320 * Math.cos(toRad(line[0][1]));
  const ky = 110_540;
  const xy = line.map(([lon, lat]) => [lon * kx, lat * ky]);
  const away = (p: number[], a: number[], b: number[]) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  const keep = new Array<boolean>(line.length).fill(false);
  keep[0] = keep[line.length - 1] = true;
  const spans: [number, number][] = [[0, line.length - 1]];
  while (spans.length > 0) {
    const [a, b] = spans.pop()!;
    let far = -1;
    let farM = toleranceM;
    for (let i = a + 1; i < b; i++) {
      const d = away(xy[i], xy[a], xy[b]);
      if (d > farM) [far, farM] = [i, d];
    }
    if (far !== -1) {
      keep[far] = true;
      spans.push([a, far], [far, b]);
    }
  }
  return line.filter((_, i) => keep[i]);
}

/** The first `m` metres of the line; the whole line if it is shorter. */
export function lineUpTo(line: LonLat[], m: number): LonLat[] {
  const along = cumulativeDistances(line);
  if (m >= along[along.length - 1]) return line;
  const i = along.findIndex((d) => d > m);
  if (i <= 0) return line.slice(0, 1);
  const t = (m - along[i - 1]) / (along[i] - along[i - 1]);
  const [a, b] = [line[i - 1], line[i]];
  return [...line.slice(0, i), [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]];
}
