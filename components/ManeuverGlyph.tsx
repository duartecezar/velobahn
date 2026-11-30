import type { Glyph } from "@/lib/maneuver";

// The junction drawn for a manoeuvre (lib/maneuver.ts), Apple Maps style: a thick white arrow along
// the way taken, coming in from below; thin translucent stubs for the other ways known at the
// junction (the other branch of a fork, the ring of a roundabout). Our routers don't return the
// side streets of a junction, so a plain turn has none.

const C: [number, number] = [24, 24];
const ARM = 15;
const STEM: [number, number] = [24, 45];
const THICK = 5.5;
const THIN = 3;

const rad = (deg: number) => (deg * Math.PI) / 180;
/** A point `len` from p in direction `deg` (0 = up, positive clockwise). */
const toward = ([x, y]: [number, number], deg: number, len: number): [number, number] => [x + len * Math.sin(rad(deg)), y - len * Math.cos(rad(deg))];
const pt = ([x, y]: [number, number]) => `${x.toFixed(2)} ${y.toFixed(2)}`;

/** A filled arrowhead with its base at `end`, pointing in direction `deg`. */
function Head({ end, deg }: { end: [number, number]; deg: number }) {
  const tip = toward(end, deg, 7);
  const left = toward(end, deg - 90, 6.5);
  const right = toward(end, deg + 90, 6.5);
  return <path d={`M${pt(tip)}L${pt(left)}L${pt(right)}Z`} fill="currentColor" />;
}

/** A way out of the junction: thick and ending in an arrowhead, or a thin stub. */
function Way({ deg, taken, from = C, len = ARM }: { deg: number; taken?: boolean; from?: [number, number]; len?: number }) {
  const end = toward(from, deg, len);
  return taken ? (
    <>
      <path d={`M${pt(from)}L${pt(end)}`} stroke="currentColor" strokeWidth={THICK} strokeLinecap="butt" fill="none" />
      <Head end={end} deg={deg} />
    </>
  ) : (
    <path d={`M${pt(from)}L${pt(toward(from, deg, len + 4))}`} stroke="currentColor" strokeOpacity={0.45} strokeWidth={THIN} strokeLinecap="round" fill="none" />
  );
}

function Stem({ to = C }: { to?: [number, number] }) {
  return <path d={`M${pt(STEM)}L${pt(to)}`} stroke="currentColor" strokeWidth={THICK} strokeLinecap="butt" strokeLinejoin="round" fill="none" />;
}

function Drawing({ glyph }: { glyph: Exclude<Glyph, { kind: "sign" }> }) {
  switch (glyph.kind) {
    case "straight":
      return (
        <>
          <Stem to={[24, 11]} />
          <Head end={[24, 11]} deg={0} />
        </>
      );
    case "turn": {
      // The way out bends from the stem at the junction, with a rounded corner.
      const end = toward(C, glyph.angle, ARM);
      return (
        <>
          <path d={`M${pt(STEM)}L${pt(C)}L${pt(end)}`} stroke="currentColor" strokeWidth={THICK} strokeLinejoin="round" fill="none" />
          <Head end={end} deg={glyph.angle} />
        </>
      );
    }
    case "keep": {
      // A fork: the branch taken thick, the other thin.
      const sign = glyph.side === "left" ? -1 : 1;
      return (
        <>
          <Way deg={-sign * 20} />
          <path d={`M${pt(STEM)}L${pt(C)}L${pt(toward(C, sign * 30, ARM))}`} stroke="currentColor" strokeWidth={THICK} strokeLinejoin="round" fill="none" />
          <Head end={toward(C, sign * 30, ARM)} deg={sign * 30} />
        </>
      );
    }
    case "uturn": {
      // Up, round, and back down on the other side.
      const sign = glyph.side === "left" ? -1 : 1;
      const up: [number, number] = [24 - sign * 6, 46];
      const top = 18;
      const down: [number, number] = [24 + sign * 6, top];
      const end: [number, number] = [24 + sign * 6, 32];
      return (
        <>
          <path
            d={`M${pt(up)}L${up[0]} ${top}A6 6 0 0 ${sign > 0 ? 1 : 0} ${pt(down)}L${pt(end)}`}
            stroke="currentColor"
            strokeWidth={THICK}
            fill="none"
          />
          <Head end={end} deg={180} />
        </>
      );
    }
    case "roundabout": {
      // The ring thin; the way round it to the exit thick. Exits counted from the right, as the
      // traffic goes in Berlin: the first to the right, the second straight on, the third left.
      const ring: [number, number] = [24, 21];
      const r = 10;
      const sign = glyph.clockwise ? -1 : 1;
      const exit = glyph.exit ?? 2;
      const exitDeg = sign * Math.max(-135, 90 - (exit - 1) * 90);
      const entry = toward(ring, 180, r);
      const out = toward(ring, exitDeg, r);
      const span = sign > 0 ? 180 - exitDeg : 180 + exitDeg;
      return (
        <>
          <circle cx={ring[0]} cy={ring[1]} r={r} stroke="currentColor" strokeOpacity={0.45} strokeWidth={THIN} fill="none" />
          <Stem to={entry} />
          <path
            d={`M${pt(entry)}A${r} ${r} 0 ${span > 180 ? 1 : 0} ${sign > 0 ? 0 : 1} ${pt(out)}`}
            stroke="currentColor"
            strokeWidth={THICK - 1}
            fill="none"
          />
          <Way deg={exitDeg} from={out} len={5} taken />
          {glyph.exit !== undefined && (
            <text x={ring[0]} y={ring[1] + 3.5} textAnchor="middle" fontSize="10" fontWeight="800" fill="currentColor">
              {glyph.exit}
            </text>
          )}
        </>
      );
    }
    case "arrive":
      return (
        <>
          <Stem to={[24, 24]} />
          <circle cx="24" cy="15" r="8" stroke="currentColor" strokeWidth={THICK - 1.5} fill="none" />
          <circle cx="24" cy="15" r="3" fill="currentColor" />
        </>
      );
  }
}

/** The manoeuvre's glyph; `label` is read out instead of the drawing. */
export function ManeuverGlyph({ glyph, label, small = false }: { glyph: Glyph; label?: string; small?: boolean }) {
  const className = small ? "maneuver-glyph small" : "maneuver-glyph";
  if (glyph.kind === "sign") {
    return (
      <span className={`${className} sign`} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
        {glyph.text}
      </span>
    );
  }
  return (
    <svg className={className} viewBox="0 0 48 48" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <Drawing glyph={glyph} />
    </svg>
  );
}
