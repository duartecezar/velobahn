// Settings' "Account & sync" group (components/SyncSettings.tsx, v0.6): the steps to turn it on, the
// sync key for Passwords, and what can be done once on. The sync client is a stand-in. Strings as
// the roadmap set them. Made-up email.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { HISTORY_KEY, type TripRecord } from "../lib/history";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { SYNC_KEY } from "../lib/sync-state";
import { statusText } from "../lib/sync-text";
import { componentHarness } from "./component-harness";

const KEY = "ABCD0FGH1JKM2NPQ3RST4VWX5YZ6";
const SHOWN = "ABCD-0FGH-1JKM-2NPQ-3RST-4VWX-5YZ6";
const EMAIL = "rider@example.com";
const submit = { preventDefault() {} };

function textOf(node: any): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.props?.children);
}

/** Every element of a type in the tree, with its props. */
function all(node: any, type: string): any[] {
  if (!node || typeof node !== "object") return [];
  if (Array.isArray(node)) return node.flatMap((n) => all(n, type));
  return [...(node.type === type ? [node.props] : []), ...all(node.props?.children, type)];
}

function stand(over: Record<string, unknown> = {}) {
  const calls: unknown[][] = [];
  const client = {
    pendingEmail: () => null,
    checkCopy: async () => ({ ok: true, next: "new-key" }),
    sendCode: async (email: string) => (calls.push(["sendCode", email]), { ok: true }),
    verifyCode: async (_e: string, code: string) => (code === "123456" ? { ok: true, next: "new-key" } : { ok: false, error: "wrong-code" }),
    newKey: () => KEY,
    turnOnNew: async (key: string) => (calls.push(["turnOnNew", key]), { ok: true }),
    turnOnExisting: async (typed: string) => (calls.push(["turnOnExisting", typed]), typed === SHOWN ? { ok: true } : { ok: false, error: "wrong-key" }),
    signOut: async () => void calls.push(["signOut"]),
    deleteAccount: async () => (calls.push(["deleteAccount"]), { ok: true }),
    syncNow: async () => void calls.push(["syncNow"]),
    key: () => KEY,
    ...over,
  };
  return { client, calls };
}

function view(name: "TurnOn" | "SignedIn", client: object) {
  const host = componentHarness("SyncSettings", name, { "@/lib/sync-app": { appSync: () => client }, "@/lib/sync-auth": { syncOffered: true } });
  return host;
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

test("signed out: what sync is, then the email, the code, and the new key; Turn on sync only once it's saved", async () => {
  const { client, calls } = stand();
  const host = view("TurnOn", client);
  let tree = host.render({});
  assert.equal(
    textOf(tree).trim(),
    "Keep your trips, saved places and settings safe, and on all your devices. Optional. Everything is locked on this phone before it's sent, so we can't read it.Turn on sync",
  );
  host.button("Turn on sync").onClick();
  tree = host.render({});
  assert.match(textOf(tree), /Your email/);
  const email = all(tree, "input")[0];
  assert.equal(email.type, "email");
  assert.equal(email.autoComplete, "email");
  email.onChange({ target: { value: EMAIL } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  assert.deepEqual(calls, [["sendCode", EMAIL]]);
  assert.match(textOf(tree), /Enter the 6-digit code we sent to rider@example\.com/);
  const code = all(tree, "input")[0];
  assert.equal(code.autoComplete, "one-time-code");
  assert.equal(code.inputMode, "numeric");
  assert.ok(host.button("Send a new code"));

  code.onChange({ target: { value: "000000" } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  assert.match(textOf(tree), /This code doesn't work\. Check it, or send a new code\./);
  all(tree, "input")[0].onChange({ target: { value: "123456" } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});

  // The new key as text to write down, and in a password field beside the account's email, so
  // submitting the form makes an iPhone offer to save it in Passwords.
  assert.match(textOf(tree), /Your sync key/);
  assert.match(textOf(tree), new RegExp(SHOWN));
  const [username, key, saved] = all(tree, "input");
  assert.deepEqual([username.type, username.autoComplete, username.value, username.className], ["email", "username", EMAIL, "sr-only"]);
  assert.equal(username.hidden, undefined, "present for Passwords, only out of sight");
  assert.deepEqual([key.type, key.autoComplete, key.value], ["password", "new-password", SHOWN]);
  key.onChange({ target: { value: "edited" } });
  tree = host.render({});
  assert.equal(all(tree, "input")[1].value, SHOWN, "the key can't be edited away");
  assert.match(
    textOf(tree),
    /You need this key to see your data on a new phone or after this phone's data is cleared\. Save it in Passwords or somewhere safe\. Without it, nobody can unlock your data, not even us\./,
  );
  assert.ok(host.button("Copy"));
  assert.match(textOf(tree), /I saved my sync key/);
  assert.equal(host.button("Turn on sync").disabled, true);
  await all(tree, "form")[0].onSubmit(submit);
  assert.equal(calls.length, 1, "not before it's saved");
  saved.onChange({ target: { checked: true } });
  tree = host.render({});
  assert.equal(host.button("Turn on sync").disabled, false);
  await all(tree, "form")[0].onSubmit(submit);
  assert.deepEqual(calls.at(-1), ["turnOnNew", KEY]);
});

test("a code can't be sent: the line says why", async () => {
  const { client } = stand({ sendCode: async () => ({ ok: false, error: "offline" }) });
  const host = view("TurnOn", client);
  host.render({});
  host.button("Turn on sync").onClick();
  let tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  assert.match(textOf(tree), /No connection\. Try again when you're online\./);
});

test("an account that already has data: the key typed in; the wrong one says so", async () => {
  const { client, calls } = stand({ verifyCode: async () => ({ ok: true, next: "enter-key" }) });
  const host = view("TurnOn", client);
  host.render({});
  host.button("Turn on sync").onClick();
  let tree = host.render({});
  all(tree, "input")[0].onChange({ target: { value: EMAIL } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  all(tree, "input")[0].onChange({ target: { value: "123456" } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  assert.match(textOf(tree), /Enter your sync key/);
  const [username, field] = all(tree, "input");
  assert.deepEqual([username.autoComplete, username.value, username.className], ["username", EMAIL, "sr-only"]);
  assert.deepEqual([field.type, field.autoComplete], ["password", "current-password"]);
  field.onChange({ target: { value: "aaaa bbbb" } });
  tree = host.render({});
  // Typed by hand, what was typed shows as text, in groups.
  assert.match(textOf(tree), /AAAA-BBBB/);
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  assert.match(textOf(tree), /This key doesn't unlock your data\. Check it and try again\./);
  all(tree, "input")[1].onChange({ target: { value: SHOWN } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  assert.deepEqual(calls.at(-1), ["turnOnExisting", SHOWN]);
});

test("signed in: how it stands; Sync now, Show sync key; Sign out and Delete my account ask first", async () => {
  const { client, calls } = stand();
  const host = view("SignedIn", client);
  const at = Date.now() - 60_000;
  let tree = host.render({ status: { kind: "synced", at } });
  assert.match(textOf(tree), /^Synced · \d\d:\d\d/);
  assert.equal(textOf(host.render({ status: { kind: "syncing" } })).startsWith("Syncing…"), true);
  assert.equal(textOf(host.render({ status: { kind: "paused", reason: "offline" } })).startsWith("Sync paused: no connection"), true);
  tree = host.render({ status: { kind: "synced", at } });
  host.button("Sync now").onClick();
  assert.deepEqual(calls, [["syncNow"]]);
  host.button("Show sync key").onClick();
  tree = host.render({ status: { kind: "synced", at } });
  assert.equal(all(tree, "input")[0].value, SHOWN);

  host.button("Sign out").onClick();
  tree = host.render({ status: { kind: "synced", at } });
  assert.match(textOf(tree), /Sign out\? Your data stays on this phone\./);
  assert.equal(calls.length, 1, "asked first");
  const confirmSignOut = all(tree, "button").filter((b) => b.children === "Sign out").at(-1);
  await confirmSignOut.onClick();
  assert.deepEqual(calls.at(-1), ["signOut"]);

  host.button("Delete my account").onClick();
  tree = host.render({ status: { kind: "synced", at } });
  assert.match(textOf(tree), /Delete your account and the copy on our server\? Your data stays on this phone\./);
  host.button("Cancel").onClick();
  tree = host.render({ status: { kind: "synced", at } });
  assert.doesNotMatch(textOf(tree), /Delete your account and/);
  host.button("Delete my account").onClick();
  tree = host.render({ status: { kind: "synced", at } });
  await all(tree, "button").filter((b) => b.children === "Delete my account").at(-1).onClick();
  assert.deepEqual(calls.at(-1), ["deleteAccount"]);
});

test("the status: today's time, else the day; paused, with why", () => {
  const at = Date.parse("2026-12-18T09:05:00Z");
  assert.equal(statusText({ kind: "synced", at }, Date.parse("2026-12-18T15:00:00Z")), "Synced · 10:05");
  assert.equal(statusText({ kind: "synced", at }, Date.parse("2026-12-19T15:00:00Z")), "Synced · Fri 18 Dec");
  assert.equal(statusText({ kind: "syncing" }, at), "Syncing…");
  assert.equal(statusText({ kind: "paused", reason: "offline" }, at), "Sync paused: no connection");
});

test("with sync on, the History sheet's backup reminder isn't shown", (t: TestContext) => {
  const trips: TripRecord[] = Array.from({ length: 6 }, (_, i) => ({
    id: `t${i}`, from: "Start", to: "End", startedAt: `2026-11-0${i + 1}T08:00:00Z`, endedAt: `2026-11-0${i + 1}T08:30:00Z`, arrived: true, bikeM: 3000, transitM: 0, transitMin: 0, lines: [],
  }));
  const map = new Map([[HISTORY_KEY, JSON.stringify(trips)]]);
  const localStorage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
  t.after(() => (original ? Object.defineProperty(globalThis, "window", original) : Reflect.deleteProperty(globalThis, "window")));
  const host = componentHarness("Backup", "BackupReminder", { "@/lib/share-csv": { shareOrDownload: async () => "shared" } });
  const props = { settings: DEFAULT_SETTINGS, trips: trips.length, onChange() {} };
  assert.match(textOf(host.render(props)), /Your trips live only on this phone/);
  map.set(SYNC_KEY, JSON.stringify({ userId: "u1", email: EMAIL, key: KEY, lastVersion: 1, tombstones: [] }));
  assert.equal(host.render(props), null);
});
