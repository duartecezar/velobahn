// The web app manifest (v0.6): installable as "Velobahn", opening on the planner, standalone, in the
// app's dark colours. Its id is "/" so the installed app keeps one identity across versions.
import assert from "node:assert/strict";
import { test } from "node:test";
import manifest from "../app/manifest";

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

test("the manifest's icons: only files that exist, each with its size; none until the icon art exists", async () => {
  const { existsSync } = await import("node:fs");
  for (const icon of manifest().icons ?? []) {
    assert.ok(existsSync(new URL(`../public${icon.src}`, import.meta.url)), icon.src);
    assert.match(icon.sizes ?? "", /^\d+x\d+$/);
  }
});
