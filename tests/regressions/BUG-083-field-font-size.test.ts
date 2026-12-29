// BUG-083 (found in the 2026-12-29 audit; BUG-013 again, first fixed in v0.2.4): iPhones zoom the
// whole page into a text field under 16px, and it stays zoomed, the trip banner off the screen.
// Since v0.5.9 the page lets people zoom (WCAG), so only 16px fields prevent it. v0.5.13's ticket
// dates took `font: inherit` from a 15px row: 15px fields. Every rule in the app's CSS that styles a
// text field must leave it at 16px or more: no smaller font-size, and no `font: inherit` without a
// font-size of its own after it. Read from app/globals.css as it ships.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
/** Selectors that reach a field one types into or picks from. */
const FIELD = /(^|[\s>+~,(])(input|select|textarea)(?![\w-])(?!\[type="?(checkbox|radio|range|color)"?\])/;

interface Rule {
  selector: string;
  body: string;
}
function rules(source: string): Rule[] {
  const out: Rule[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of source.matchAll(re)) out.push({ selector: m[1].trim(), body: m[2] });
  return out;
}
const px = (value: string) => {
  const m = /^(\d+(?:\.\d+)?)px$/.exec(value.trim());
  return m ? Number(m[1]) : null;
};

test("BUG-083: no rule leaves a text field under 16px", () => {
  const bad: string[] = [];
  for (const { selector, body } of rules(css)) {
    if (!FIELD.test(selector) || selector.startsWith("@")) continue;
    const decls = body.split(";").map((d) => d.split(":").map((s) => s.trim()));
    let size: number | "inherit" | null = null;
    for (const [prop, value = ""] of decls) {
      if (prop === "font-size") size = px(value) ?? (value === "inherit" ? "inherit" : size);
      if (prop === "font") size = /\binherit\b/.test(value) ? "inherit" : (px(value.split(/\s+/).find((v) => /px$/.test(v)) ?? "") ?? size);
    }
    // The base rule `button, input { font: inherit }` is followed by `input { font-size: 16px }`.
    if (selector === "button,\ninput" || selector === "button, input") continue;
    if (size === "inherit" || (typeof size === "number" && size < 16)) bad.push(`${selector.replace(/\s+/g, " ")} → ${size}`);
  }
  assert.deepEqual(bad, []);
});

test("BUG-083: the base rule keeps every input at 16px", () => {
  assert.match(css, /(^|\n)input\s*\{[^}]*font-size:\s*16px/);
});
