// D9 (v0.9.1): every line badge's lettering reads at 4.5:1 or more, in both themes (the badge
// keeps its own colours whatever the theme). Only the lettering changed: the line colours on badges
// and on the map are the same as before. Cancelled lines are no longer faded, and field outlines
// are told apart from decorative dividers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { NETWORK_LINE_COLORS, contrast, lineStyle } from "../lib/line-colors";

const BLACK = "#000000";

test("D9: every S-Bahn and U-Bahn badge, tram, bus and the fallback reads at 4.5:1 or more", () => {
  const styles = [
    ...NETWORK_LINE_COLORS.map(([line]) => [line, lineStyle({ lineName: line, transitMode: line.startsWith("U") ? "SUBWAY" : "SUBURBAN" })] as const),
    ["tram", lineStyle({ lineName: "M10", transitMode: "TRAM" })] as const,
    ["bus", lineStyle({ lineName: "100", transitMode: "BUS" })] as const,
    ["fallback", lineStyle({ lineName: "FEX", transitMode: "REGIONAL_RAIL" })] as const,
  ];
  for (const [name, s] of styles) assert.ok(contrast(s.bg, s.fg) >= 4.5, `${name}: ${contrast(s.bg, s.fg).toFixed(2)}`);
});

test("D9: black lettering on the nine lines where white read below 4.5:1; U3 6.44:1, U2 5.56:1", () => {
  for (const line of ["S15", "S2", "S25", "S26", "S42", "U2", "U3", "U6", "U7"]) assert.equal(lineStyle({ lineName: line }).fg, BLACK, line);
  for (const line of ["S41", "S7", "S9", "U8"]) assert.equal(lineStyle({ lineName: line }).fg, "#ffffff", `${line} keeps white`);
  assert.equal(contrast(lineStyle({ lineName: "U3" }).bg, BLACK).toFixed(2), "6.44");
  assert.equal(contrast(lineStyle({ lineName: "U2" }).bg, BLACK).toFixed(2), "5.56");
});

test("D9: the line colours themselves (badges and map) are unchanged", () => {
  const map = Object.fromEntries(NETWORK_LINE_COLORS);
  assert.deepEqual(
    { S1: map.S1, S2: map.S2, S42: map.S42, S41: map.S41, U2: map.U2, U3: map.U3, U6: map.U6, U7: map.U7, S15: map.S15 },
    { S1: "#DA6DAB", S2: "#4C9046", S42: "#CC6319", S41: "#AF5A38", U2: "#E94E0F", U3: "#00A092", U6: "#846DAA", U7: "#009BD9", S15: "#DA6BA2" },
  );
  assert.equal(lineStyle({ lineName: "M10", transitMode: "TRAM" }).bg, "#E30613");
  assert.equal(lineStyle({ lineName: "100", transitMode: "BUS" }).bg, "#A5027D");
});

test("D9: a regional train's own colour gets the lettering with the higher contrast (#888888: black, 5.92:1)", () => {
  const grey = lineStyle({ lineName: "RE1", transitMode: "REGIONAL_RAIL", color: "#888888" });
  assert.equal(grey.bg, "#888888");
  assert.equal(grey.fg, BLACK);
  assert.ok(contrast(grey.bg, grey.fg) >= 4.5);
  assert.equal(lineStyle({ lineName: "RE2", transitMode: "REGIONAL_RAIL", color: "#1a237e" }).fg, "#ffffff");
  for (const color of ["#ff0000", "#00ff00", "#0000ff", "#777777", "#999999", "#e30613", "#ffcc00", "#005500"]) {
    const s = lineStyle({ lineName: "RE", transitMode: "REGIONAL_RAIL", color });
    assert.ok(contrast(s.bg, s.fg) >= 4.5, `${color}: ${contrast(s.bg, s.fg).toFixed(2)}`);
  }
});

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, selector);
  return css.slice(at, css.indexOf("\n}", at)).replace(/\s+/g, " ");
};

test("D9: cancelled chips and station destinations are not faded; the strike and 'Cancelled' stay red", () => {
  assert.match(rule(".chip-group.cancelled .chip"), /opacity: 1;/);
  assert.match(rule(".station-departure.cancelled .station-departure-to,\n.station-departure.cancelled .chip-group"), /opacity: 1;/);
  assert.match(rule(".station-departure.cancelled s"), /color: var\(--error\)/);
  assert.match(rule(".chip-cancelled,\n.leg-what.cancelled b"), /color: var\(--error\)/);
});

test("D9: fields are outlined in --muted (5.12:1 light, 6.99:1 dark); decorative dividers stay --border", () => {
  for (const selector of [
    ".address input,\n.time input",
    ".sheet-field input,\n.sheet-field select",
    ".sheet-field textarea",
    ".report-field textarea",
    ".ticket-dates-range input",
    ".move-code",
    ".sync-field",
  ])
    assert.match(rule(selector), /border: 1px solid var\(--muted\);/, selector);
  assert.match(rule(".itinerary"), /border: 1px solid var\(--border\);/, "a card's outline is a divider");
  assert.equal(contrast("#676e7c", "#ffffff").toFixed(2), "5.12");
  assert.equal(contrast("#9ca3af", "#111827").toFixed(2), "6.99");
  assert.match(css, /--muted: #676e7c;/);
  assert.match(css, /--muted: #9ca3af;/);
});

test("D9: focus rings: 2px --focus at 2px outside; inside the clipped route header, at -6px", () => {
  assert.match(rule(":focus-visible"), /outline: 2px solid var\(--focus\); outline-offset: 2px;/);
  assert.match(rule(".itinerary-head:focus-visible"), /outline: 2px solid var\(--focus\); outline-offset: -6px;/);
  assert.ok(contrast("#2563eb", "#ffffff") >= 3 && contrast("#60a5fa", "#111827") >= 3);
});
