// Executes a component's handlers and effects with explicit renders, without a DOM dependency.
// Browser APIs and child components are supplied by each test. This is not a layout test.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

export function componentHarness(file: string, name: string, mocks: Record<string, unknown> = {}) {
  const slots: any[] = [];
  let cursor = 0;
  let changed = false;
  let pending: (() => void)[] = [];
  const equal = (a: unknown[] | undefined, b: unknown[] | undefined) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const hooks = {
    useState(initial: any) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], (value: any) => {
        const next = typeof value === "function" ? value(slots[i]) : value;
        if (!Object.is(next, slots[i])) { slots[i] = next; changed = true; }
      }];
    },
    useRef(initial: any) {
      const i = cursor++;
      return slots[i] ??= { current: initial };
    },
    useMemo(make: () => any, deps: unknown[]) {
      const i = cursor++;
      if (!slots[i] || !equal(slots[i].deps, deps)) slots[i] = { value: make(), deps };
      return slots[i].value;
    },
    useCallback(callback: (...args: any[]) => any, deps: unknown[]) {
      return hooks.useMemo(() => callback, deps);
    },
    useSyncExternalStore(_subscribe: unknown, getSnapshot: () => unknown) {
      return getSnapshot();
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      const i = cursor++;
      if (slots[i] && equal(slots[i].deps, deps)) return;
      pending.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: effect() }; });
    },
  };
  const url = new URL(`../components/${file}.tsx`, import.meta.url);
  const require = createRequire(url);
  const source = ts.transpileModule(readFileSync(url, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} as Record<string, any> };
  new Function("require", "exports", source)((id: string) => {
    if (id === "react") return hooks;
    if (id in mocks) return mocks[id];
    if (id.startsWith("@/")) return require(new URL(`../${id.slice(2)}.ts`, import.meta.url).pathname);
    return require(id);
  }, module.exports);
  let tree: any;
  return {
    render(props: any) {
      let renders = 0;
      do {
        changed = false;
        cursor = 0;
        tree = module.exports[name](props);
        const effects = pending;
        pending = [];
        effects.forEach((effect) => effect());
        if (++renders > 50) throw new Error("Component did not settle");
      } while (changed);
      return tree;
    },
    find(type: string) {
      const find = (node: any): any => {
        if (!node || typeof node !== "object") return null;
        if (Array.isArray(node)) return node.map(find).find(Boolean);
        return node.type === type ? node.props : find(node.props?.children);
      };
      return find(tree);
    },
    button(label: string) {
      const find = (node: any): any => {
        if (!node || typeof node !== "object") return null;
        if (Array.isArray(node)) return node.map(find).find(Boolean);
        if (node.type === "button" && (node.props["aria-label"] === label || node.props.children === label)) return node;
        return find(node.props?.children);
      };
      const button = find(tree);
      if (!button) throw new Error(`No button: ${label}`);
      return button.props;
    },
    unmount() { slots.forEach((s) => s?.cleanup?.()); },
  };
}
