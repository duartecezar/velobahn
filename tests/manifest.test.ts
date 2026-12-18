// The web app manifest (v0.6): installable as "Velobahn", opening on the planner, standalone, in the
// app's dark colours. Its id is "/" so the installed app keeps one identity across versions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, existsSync } from "node:fs";
import manifest from "../app/manifest";

/** A PNG's size and whether it has an alpha channel, from its header (IHDR): no image library needed. */
function png(path: string) {
  const bytes = readFileSync(new URL(path, import.meta.url));
  assert.equal(bytes.toString("ascii", 12, 16), "IHDR", path);
  const colourType = bytes[25];
  return { size: `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, alpha: colourType === 4 || colourType === 6 };
}

test("the manifest: name, id, start and scope, standalone, the dark colours", () => {
  const m = manifest();
  assert.equal(m.name, "Velobahn");
  assert.equal(m.short_name, "Velobahn");
  assert.equal(m.id, "/");
  assert.equal(m.start_url, "/");
  assert.equal(m.scope, "/");
  assert.equal(m.display, "standalone");
  // --bg in dark mode (app/globals.css).
  assert.equal(m.theme_color, "#111827");
  assert.equal(m.background_color, "#111827");
});

test("the manifest's icons: 192 and 512, and a maskable 512, each a file of its stated size, opaque", () => {
  const icons = manifest().icons ?? [];
  assert.deepEqual(icons.map((i) => `${i.sizes} ${i.purpose ?? "any"}`), ["192x192 any", "512x512 any", "512x512 maskable"]);
  for (const icon of icons) {
    assert.equal(icon.type, "image/png");
    const file = png(`../public${icon.src}`);
    assert.equal(file.size, icon.sizes, icon.src);
    assert.equal(file.alpha, false, icon.src);
  }
});

test("the Home Screen icon and the favicons sit where Next links them", () => {
  assert.deepEqual(png("../app/apple-icon.png"), { size: "180x180", alpha: false });
  assert.ok(existsSync(new URL("../app/icon.svg", import.meta.url)));
  assert.ok(existsSync(new URL("../app/favicon.ico", import.meta.url)));
});
