import { BIKE_COLOR } from "@/lib/format";
import type { LonLat } from "@/lib/geo";
import type { TrackPart } from "@/lib/history";

// A small drawing of a trip's trace for the history list: no map tiles, just the way taken,
// by bike in the app's indigo and by train in the line's colour, a dot where it started and a
// ring where it ended.

const W = 96;
const H = 72;
const PAD = 9;

export const partColor = (part: TrackPart) => (part.kind === "bike" ? BIKE_COLOR : part.color);

/** The trace on a W × H box, keeping its shape: metres east and north, scaled to fit. */
function fit(track: TrackPart[]): { color: string; points: LonLat[] }[] {
  const all = track.flatMap((p) => p.points);
  const kx = Math.cos((all[0][1] * Math.PI) / 180);
  const xs = all.map(([lon]) => lon * kx);
  const ys = all.map(([, lat]) => lat);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((W - 2 * PAD) / Math.max(maxX - minX, 1e-6), (H - 2 * PAD) / Math.max(maxY - minY, 1e-6));
  const dx = (W - (maxX - minX) * scale) / 2;
  const dy = (H - (maxY - minY) * scale) / 2;
  return track.map((part) => ({
    color: partColor(part),
    points: part.points.map(([lon, lat]): LonLat => [dx + (lon * kx - minX) * scale, H - dy - (lat - minY) * scale]),
  }));
}

const path = (points: LonLat[]) => points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

export function TrackThumb({ track }: { track?: TrackPart[] }) {
  if (!track || track.length === 0) {
    // An older trip, or one beyond the newest hundred: no trace, a quiet stand-in.
    return (
      <svg className="track-thumb none" viewBox={`0 0 ${W} ${H}`} aria-label="No map for this trip">
        <rect width={W} height={H} rx="10" />
        <path d="M22 50 C 36 22, 52 58, 74 24" fill="none" strokeDasharray="3 5" strokeWidth="2.5" strokeLinecap="round" />
      </svg>
    );
  }
  const parts = fit(track);
  const [start, end] = [parts[0].points[0], parts[parts.length - 1].points.at(-1)!];
  return (
    <svg className="track-thumb" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <rect width={W} height={H} rx="10" />
      {parts.map((p, i) => (
        <path key={i} d={path(p.points)} fill="none" stroke={p.color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      ))}
      <circle cx={start[0]} cy={start[1]} r="3.5" fill={parts[0].color} />
      <circle className="track-end" cx={end[0]} cy={end[1]} r="3.5" fill="none" stroke={parts[parts.length - 1].color} strokeWidth="2" />
    </svg>
  );
}
