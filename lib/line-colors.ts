// Line colours exactly as Google Maps shows them for Berlin (read from the
// line badges on maps.google.com, 2026-11-02). Transitous sends slightly
// different shades for some lines (S5 #eb7405 vs #F27822, S7 #816da6 vs
// #7A6DAC), so S-Bahn and U-Bahn lines use this table, and every tram and bus
// uses the one colour Google gives all of them.
//
// The lettering is ours, not Google's: black wherever white would read below 4.5:1 on the line's
// colour (WCAG, design decision D9 of v0.9.1). The colours themselves, on badges and the map, stay.

import type { Leg } from "./contract";

export interface LineStyle {
  /** Badge background and the colour of the line on the map. */
  bg: string;
  /** Text on the badge. */
  fg: string;
}

const BLACK = "#000000";
const WHITE = "#ffffff";

const LINES: Record<string, LineStyle> = {
  S1: { bg: "#DA6DAB", fg: BLACK },
  S15: { bg: "#DA6BA2", fg: BLACK },
  S2: { bg: "#4C9046", fg: BLACK },
  S25: { bg: "#4C9046", fg: BLACK },
  S26: { bg: "#4C9046", fg: BLACK },
  S3: { bg: "#0066AD", fg: WHITE },
  S41: { bg: "#AF5A38", fg: WHITE },
  S42: { bg: "#CC6319", fg: BLACK },
  // ⚠️ S45 did not show up on Google Maps during the check; S46 and S47 share this colour.
  S45: { bg: "#C59555", fg: BLACK },
  S46: { bg: "#C59555", fg: BLACK },
  S47: { bg: "#C59555", fg: BLACK },
  S5: { bg: "#F27822", fg: BLACK },
  S7: { bg: "#7A6DAC", fg: WHITE },
  S75: { bg: "#7A6DAC", fg: WHITE },
  S8: { bg: "#5AB344", fg: BLACK },
  S85: { bg: "#5AB344", fg: BLACK },
  S9: { bg: "#953050", fg: WHITE },
  U1: { bg: "#62AD2D", fg: BLACK },
  U2: { bg: "#E94E0F", fg: BLACK },
  U3: { bg: "#00A092", fg: BLACK },
  U4: { bg: "#F2CA00", fg: BLACK },
  U5: { bg: "#815238", fg: WHITE },
  U6: { bg: "#846DAA", fg: BLACK },
  U7: { bg: "#009BD9", fg: BLACK },
  U8: { bg: "#00599A", fg: WHITE },
  U9: { bg: "#F18700", fg: BLACK },
};

/** S-Bahn and U-Bahn lines and their map colour, for drawing the whole network. */
export const NETWORK_LINE_COLORS: [string, string][] = Object.entries(LINES).map(([ref, style]) => [ref, style.bg]);

const TRAM: LineStyle = { bg: "#E30613", fg: WHITE };
const BUS: LineStyle = { bg: "#A5027D", fg: WHITE };
const FALLBACK: LineStyle = { bg: "#5F6368", fg: WHITE };

/** A colour's relative luminance (WCAG 2, sRGB). */
function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast between two colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white text, whichever has the higher contrast on the background (D9). */
function textOn(hex: string): string {
  return contrast(hex, BLACK) >= contrast(hex, WHITE) ? BLACK : WHITE;
}

/** A leg's line, or a departure's ({ lineName, transitMode, color }). */
export function lineStyle(leg: Pick<Leg, "lineName" | "transitMode" | "color">): LineStyle {
  const name = (leg.lineName ?? "").replace(/\s+/g, "").toUpperCase();
  if (LINES[name]) return LINES[name];
  if (leg.transitMode === "TRAM") return TRAM;
  if (leg.transitMode === "BUS") return BUS;
  // Regional trains and ferries: Transitous' colour where there is one.
  if (leg.color && /^#[0-9a-f]{6}$/i.test(leg.color)) return { bg: leg.color, fg: textOn(leg.color) };
  return FALLBACK;
}
