// Load server modules in isolated Node tests without Next's bundler; all fetches are mocked.
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import ts from "typescript";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (specifier.startsWith("@/")) {
      const path = `${specifier.slice(2)}${specifier.endsWith(".json") ? "" : ".ts"}`;
      return next(new URL(`../${path}`, import.meta.url).href, context);
    }
    if (specifier === "next/server") return next("next/server.js", context);
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith(".json") && url.includes("/lib/server/data/")) {
      return { format: "module", source: `export default ${readFileSync(new URL(url), "utf8")}`, shortCircuit: true };
    }
    // Node's strip-only mode does not support TransitousError's parameter properties.
    if (url.endsWith("/lib/server/transitous.ts")) {
      const source = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
      }).outputText;
      return { format: "module", source, shortCircuit: true };
    }
    return next(url, context);
  },
});
