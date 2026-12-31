import assert from "node:assert/strict";
import { test } from "node:test";
import { jsonObject } from "../../lib/server/ip-limit";

test("BUG-085: oversized chunked bodies are cancelled before the remaining input is read", async () => {
  let pulls = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls++;
      if (pulls <= 5) controller.enqueue(new TextEncoder().encode("x".repeat(2001)));
      else controller.close();
    },
    cancel() { cancelled = true; },
  }, { highWaterMark: 0 });
  const request = new Request("https://example.com/api/count", { method: "POST", body, duplex: "half" } as RequestInit);
  assert.equal(await jsonObject(request, 2000), null);
  assert.equal(pulls, 1);
  assert.equal(cancelled, true);
});

test("BUG-085: character limits preserve UTF-8 names split across byte chunks", async () => {
  const text = JSON.stringify({ station: "S Schöneweide" });
  const bytes = new TextEncoder().encode(text);
  const request = () => new Request("https://example.com/api/count", {
    method: "POST", duplex: "half",
    body: new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(Uint8Array.of(byte)); c.close(); } }),
  } as RequestInit);
  assert.deepEqual(await jsonObject(request(), text.length), { station: "S Schöneweide" });
  assert.equal(await jsonObject(request(), text.length - 1), null);
});
