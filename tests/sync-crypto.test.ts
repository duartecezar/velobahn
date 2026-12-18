// The sync key and the lock on the synced copy (v0.6): a random key made on the first device,
// AES-256-GCM with a key from HKDF over it, a fresh IV each time. The server only ever sees the
// locked copy. Made-up data and ids.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cryptoKeyFor, groupedKey, lock, newSyncKey, normalizeSyncKey, unlock } from "../lib/sync-crypto";

const USER = "8a7d1c2e-0000-4000-8000-000000000001";
const data = { v: 1, keys: { "bike-project:history:v1": [{ id: "t1", from: "Start", to: "End" }] }, tombstones: [] };

test("a new sync key: 28 characters, 140 random bits, in groups of 4, never the same twice", () => {
  const key = newSyncKey();
  assert.match(key, /^[0-9A-HJKMNP-TV-Z]{28}$/);
  assert.notEqual(newSyncKey(), key);
  const shown = groupedKey(key);
  assert.match(shown, /^([0-9A-Z]{4}-){6}[0-9A-Z]{4}$/);
  assert.equal(normalizeSyncKey(shown), key);
});

test("a key typed back: spaces, dashes, lower case and look-alike letters are forgiven; anything else isn't a key", () => {
  const key = "ABCD0FGH1JKM2NPQ3RST4VWX5YZ6";
  assert.equal(normalizeSyncKey(" abcd-ofgh ijkm-2npq-3rst-4vwx-5yz6 "), key);
  assert.equal(normalizeSyncKey("ABCD-0FGH-LJKM-2NPQ-3RST-4VWX-5YZ6"), key);
  assert.equal(normalizeSyncKey("ABCD-0FGH-1JKM-2NPQ-3RST-4VWX-5YZ"), null);
  assert.equal(normalizeSyncKey("ABCD-0FGH-1JKM-2NPQ-3RST-4VWX-5YU6"), null);
  assert.equal(normalizeSyncKey(""), null);
});

test("locked and unlocked again: the same data; a fresh IV each time; the copy reveals nothing", async () => {
  const key = await cryptoKeyFor(newSyncKey(), USER);
  const a = await lock(key, data);
  const b = await lock(key, data);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ciphertext, b.ciphertext);
  assert.equal(Buffer.from(a.iv, "base64").length, 12);
  assert.ok(a.size > 0 && a.size === Buffer.from(a.ciphertext, "base64").length);
  assert.ok(!Buffer.from(a.ciphertext, "base64").toString("latin1").includes("Start"));
  assert.deepEqual(await unlock(key, a), { ok: true, data });
});

test("the wrong key, another account's key, or a damaged copy: a clean no, never an exception", async () => {
  const syncKey = newSyncKey();
  const locked = await lock(await cryptoKeyFor(syncKey, USER), data);
  assert.deepEqual(await unlock(await cryptoKeyFor(newSyncKey(), USER), locked), { ok: false });
  assert.deepEqual(await unlock(await cryptoKeyFor(syncKey, "8a7d1c2e-0000-4000-8000-000000000002"), locked), { ok: false });
  const key = await cryptoKeyFor(syncKey, USER);
  const bytes = Buffer.from(locked.ciphertext, "base64");
  bytes[3] ^= 1;
  assert.deepEqual(await unlock(key, { ...locked, ciphertext: bytes.toString("base64") }), { ok: false });
  assert.deepEqual(await unlock(key, { iv: "x", ciphertext: "not base64!" }), { ok: false });
  assert.deepEqual(await unlock(key, { iv: locked.iv, ciphertext: "" }), { ok: false });
});
