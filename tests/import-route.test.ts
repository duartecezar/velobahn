import "./server-loader.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_LIST_LINK } from "../lib/google-list";

const { POST } = await import("../app/api/import-list/route");

test("a broken percent escape returns the import validation response without fetching", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("unexpected request"); });
  const response = await POST(new Request("http://localhost/api/import-list", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "https://www.google.com/maps/@/data=%" }),
  }));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: { code: "bad_request", message: NO_LIST_LINK } });
  assert.equal(fetch.mock.callCount(), 0);
});
