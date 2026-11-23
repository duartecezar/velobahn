import assert from "node:assert/strict";
import { test } from "node:test";
import { shareOrDownload } from "../lib/share-csv";

const csv = { name: "trips-all.csv", text: "\uFEFFDate,From\r\n2026-11-01,Place A\r\n", trips: 1 };

test("CSV sharing falls back on unsupported or failed sharing and releases download URLs", async (t) => {
  let capability: "missing" | "false" | "true" | "throws" = "missing";
  let shareResult: "success" | "cancel" | "failure" = "success";
  let clicks = 0;
  let removed = 0;
  let revoked = 0;
  let shared = 0;
  let clickFails = false;
  let offered: File | undefined;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: {
    get canShare() {
      if (capability === "missing") return undefined;
      return () => {
        if (capability === "throws") throw new Error("blocked");
        return capability === "true";
      };
    },
    async share({ files }: { files: File[] }) {
      shared++;
      offered = files[0];
      if (shareResult !== "success") throw new DOMException("not shared", shareResult === "cancel" ? "AbortError" : "NotAllowedError");
    },
  } });
  const link = { href: "", download: "", click() { clicks++; if (clickFails) throw new Error("blocked"); }, remove() { removed++; } };
  Object.defineProperty(globalThis, "document", { configurable: true, value: {
    createElement: () => link, querySelector: () => null, body: { append() {} },
  } });
  t.after(() => {
    for (const [key, descriptor] of [["navigator", originalNavigator], ["document", originalDocument]] as const) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  t.mock.method(URL, "createObjectURL", () => "blob:test");
  t.mock.method(URL, "revokeObjectURL", () => { revoked++; });
  t.mock.method(globalThis, "setTimeout", ((callback: () => void) => { callback(); return 0; }) as unknown as typeof setTimeout);
  for (capability of ["missing", "false", "throws"] as const) assert.equal(await shareOrDownload(csv), "downloaded");
  assert.equal(clicks, 3);
  assert.equal(revoked, 3);
  assert.equal(removed, 3);
  assert.equal(link.download, csv.name);
  capability = "true";
  assert.equal(await shareOrDownload(csv), "shared");
  assert.equal(offered?.name, csv.name);
  assert.deepEqual(new Uint8Array(await offered!.arrayBuffer()), new TextEncoder().encode(csv.text));
  shareResult = "cancel";
  assert.equal(await shareOrDownload(csv), "cancelled");
  assert.equal(clicks, 3);
  shareResult = "failure";
  assert.equal(await shareOrDownload(csv), "downloaded");
  assert.equal(shared, 3);
  clickFails = true;
  capability = "false";
  await assert.rejects(shareOrDownload(csv), /blocked/);
  assert.equal(revoked, 5);
  assert.equal(removed, 5);
});
