// The lock on the synced copy (v0.6, roadmap 2026-12-18). The first device makes a random sync key;
// the data is locked on the phone with AES-256-GCM, under a key from HKDF over the sync key and the
// account's id, with a fresh 12-byte IV each time, before it goes anywhere. The server keeps only
// the IV and the locked bytes. Nothing here is home-made: WebCrypto does the work. No passphrase:
// the sync key is random, 140 bits, so nothing needs stretching.

import { fromBase64, through, toBase64 } from "./move-data";

/** Crockford's base32: no I, L, O or U, so a key read aloud or typed back is hard to get wrong. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** 28 characters of 5 bits: 140 bits, more than the 128 asked for, in 7 groups of 4. */
const KEY_LENGTH = 28;
const SALT = "velobahn-sync-v1";
/** Bound to the format, so a copy can't be read as another kind of data. */
const AAD = new TextEncoder().encode("velobahn-sync-v1");
/** The first byte inside the lock: how the JSON after it is packed. */
const DEFLATED = 1;
const PLAIN = 0;

/** A new sync key: 28 random characters from 32, by the browser's own random source. */
export function newSyncKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  // 256 is a multiple of 32: each character is equally likely.
  return Array.from(bytes, (b) => ALPHABET[b & 31]).join("");
}

/** "ABCD-EFGH-…": the key as shown, in groups of 4. */
export function groupedKey(key: string): string {
  return key.match(/.{1,4}/g)?.join("-") ?? key;
}

/** A key as typed: spaces, dashes and case don't matter, nor O for 0 or I and L for 1. Null if it isn't one. */
export function normalizeSyncKey(text: string): string | null {
  const key = text.toUpperCase().replace(/[\s-]+/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return key.length === KEY_LENGTH && [...key].every((c) => ALPHABET.includes(c)) ? key : null;
}

const utf8 = (text: string) => new TextEncoder().encode(text);

/** The AES-256-GCM key for this account, from the sync key by HKDF-SHA-256. Can't be read back out. */
export async function cryptoKeyFor(syncKey: string, userId: string): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", utf8(syncKey), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: utf8(SALT), info: utf8(userId) },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** What the server keeps: the IV and the locked bytes, in base64, and their size in bytes. */
export interface Locked {
  iv: string;
  ciphertext: string;
}

/** The data locked: JSON, deflated where the browser can, then AES-GCM with a fresh IV. */
export async function lock(key: CryptoKey, data: unknown): Promise<Locked & { size: number }> {
  const json = utf8(JSON.stringify(data));
  const packed = typeof CompressionStream === "function" ? await through(json, new CompressionStream("deflate-raw")) : null;
  const body = packed ?? json;
  const plain = new Uint8Array(body.length + 1);
  plain[0] = packed ? DEFLATED : PLAIN;
  plain.set(body, 1);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, key, plain));
  return { iv: toBase64(iv), ciphertext: toBase64(sealed), size: sealed.length };
}

/** The data, or a plain no: a wrong key, another account's copy or damaged bytes all fail the same way. */
export async function unlock(key: CryptoKey, locked: Locked): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const iv = fromBase64(locked.iv);
    if (iv.length !== 12) return { ok: false };
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: AAD }, key, fromBase64(locked.ciphertext) as BufferSource));
    const body = plain.subarray(1);
    const json = plain[0] === DEFLATED ? await through(body, new DecompressionStream("deflate-raw")) : plain[0] === PLAIN ? body : null;
    if (!json) return { ok: false };
    return { ok: true, data: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)) };
  } catch {
    return { ok: false };
  }
}
