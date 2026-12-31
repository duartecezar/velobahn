// Settings' "Account & sync" group (components/SyncSettings.tsx, v0.6): the steps to turn it on, the
// sync key for Passwords, and what can be done once on. The sync client is a stand-in. Strings as
// the roadmap set them. Made-up email.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

// D8 (v0.9.1): focus carried through each step the rider takes, never on a refresh; one polite
// line while it works; errors tied to their field; the key never in a live region; Copy says
// whether it worked; Delete my account asked with Cancel first.

function page(t: TestContext) {
  const focused: string[] = [];
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { getElementById: (id: string) => ({ focus: () => focused.push(id) }) },
  });
  t.after(() => (saved ? Object.defineProperty(globalThis, "document", saved) : Reflect.deleteProperty(globalThis, "document")));
  return focused;
}
const statusLines = (tree: any): any[] => {
  const out: any[] = [];
  const walk = (n: any): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (n.props?.role === "status" || n.props?.role === "alert") out.push(n.props);
    walk(n.props?.children);
  };
  walk(tree);
  return out;
};

test("D8: focus follows the rider: email, code, the new key's label; a wrong code back to the field, marked invalid; Cancel back to Turn on sync", async (t) => {
  const focused = page(t);
  const { client } = stand();
  const host = view("TurnOn", client);
  host.render({});
  host.button("Turn on sync").onClick();
  let tree = host.render({});
  assert.deepEqual(focused, ["sync-email"]);
  all(tree, "input")[0].onChange({ target: { value: EMAIL } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  assert.deepEqual(focused, ["sync-email", "sync-code"]);
  all(tree, "input")[0].onChange({ target: { value: "000000" } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  assert.equal(focused.at(-1), "sync-code");
  const code = all(tree, "input")[0];
  assert.equal(code["aria-describedby"], "sync-note");
  assert.equal(code["aria-invalid"], true);
  assert.equal(all(tree, "p").find((p) => p.id === "sync-note").role, "alert");
  all(tree, "input")[0].onChange({ target: { value: "123456" } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  assert.equal(focused.at(-1), "sync-key-label");
  const label = all(tree, "label").find((l) => l.id === "sync-key-label");
  assert.equal(label.tabIndex, -1);
  assert.equal(all(tree, "input")[1]["aria-invalid"], undefined, "the new key's field isn't marked");
  await host.button("Cancel").onClick();
  await settle();
  host.render({});
  assert.equal(focused.at(-1), "sync-turn-on");
});

test("D8: a connection error is tied to the field without marking it invalid", async (t) => {
  page(t);
  const { client } = stand({ sendCode: async () => ({ ok: false, error: "offline" }) });
  const host = view("TurnOn", client);
  host.render({});
  host.button("Turn on sync").onClick();
  let tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  const email = all(tree, "input")[0];
  assert.equal(email["aria-describedby"], "sync-note");
  assert.equal(email["aria-invalid"], undefined);
});

test("D8: another device: the key field next; a wrong key back there, marked invalid", async (t) => {
  const focused = page(t);
  const { client } = stand({ verifyCode: async () => ({ ok: true, next: "enter-key" }) });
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
  assert.equal(focused.at(-1), "sync-key-enter");
  all(tree, "input")[1].onChange({ target: { value: "WRONG" } });
  tree = host.render({});
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({});
  assert.equal(focused.at(-1), "sync-key-enter");
  assert.equal(all(tree, "input")[1]["aria-invalid"], true);
});

test("D8: while it works, one polite line says what, and it never holds the key", async (t) => {
  page(t);
  let finish: (v: unknown) => void = () => {};
  const wait = () => new Promise((r) => (finish = r));
  const { client } = stand({ sendCode: wait, verifyCode: wait, turnOnNew: wait });
  const host = view("TurnOn", client);
  host.render({});
  host.button("Turn on sync").onClick();
  let tree = host.render({});
  all(tree, "input")[0].onChange({ target: { value: EMAIL } });
  tree = host.render({});
  const said: string[] = [];
  const step = async (run: () => unknown, answer: unknown) => {
    void run();
    tree = host.render({});
    said.push(statusLines(tree).filter((p) => p.role === "status").map((p) => textOf(p.children)).join("|"));
    finish(answer);
    await settle();
    tree = host.render({});
  };
  await step(() => all(tree, "form")[0].onSubmit(submit), { ok: true });
  all(tree, "input")[0].onChange({ target: { value: "123456" } });
  tree = host.render({});
  await step(() => all(tree, "form")[0].onSubmit(submit), { ok: true, next: "new-key" });
  all(tree, "input")[2].onChange({ target: { checked: true } });
  tree = host.render({});
  await step(() => all(tree, "form")[0].onSubmit(submit), { ok: true });
  assert.deepEqual(said, ["Sending code…", "Checking code…", "Turning on sync…"]);
  assert.equal(statusLines(tree).filter((p) => p.role === "status").map((p) => textOf(p.children)).join(""), "", "quiet again");
  for (const line of statusLines(tree)) assert.doesNotMatch(textOf(line.children), new RegExp(KEY.slice(0, 4)));
});

test("D8: a reload that resumes at the key moves no focus", async (t) => {
  const focused = page(t);
  const { client } = stand({ pendingEmail: () => EMAIL });
  const host = view("TurnOn", client);
  host.render({});
  await settle();
  const tree = host.render({});
  assert.match(textOf(tree), /Your sync key/);
  assert.deepEqual(focused, []);
});

test("D8: Copy sync key: 'Copied' when it worked; a refusal says how to copy it by hand", async (t) => {
  page(t);
  for (const works of [true, false]) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async () => { if (!works) throw new Error("denied"); } } } });
    try {
      const { client } = stand();
      const host = view("SignedIn", client);
      host.render({ status: { kind: "synced", at: Date.now() } });
      host.button("Show sync key").onClick();
      host.render({ status: { kind: "synced", at: Date.now() } });
      assert.ok(host.button("Copy sync key"), "named for what it copies");
      await host.button("Copy sync key").onClick();
      await settle();
      const tree = host.render({ status: { kind: "synced", at: Date.now() } });
      if (works) assert.equal(host.button("Copied").children, "Copied");
      else {
        const alert = statusLines(tree).find((p) => p.role === "alert");
        assert.equal(textOf(alert.children), "Couldn't copy the key. Select it and copy it manually.");
        assert.equal(alert.className, "sync-copy-error");
      }
    } finally {
      saved ? Object.defineProperty(globalThis, "navigator", saved) : Reflect.deleteProperty(globalThis, "navigator");
    }
  }
});

test("D8: signed in: Show and Hide sync key; just turned on, the status takes focus", (t) => {
  const focused = page(t);
  const { client } = stand();
  const host = view("SignedIn", client);
  host.render({ status: { kind: "synced", at: Date.now() }, takeFocus: () => true });
  assert.deepEqual(focused, ["sync-status"]);
  assert.equal(host.button("Show sync key")["aria-expanded"], false);
  host.button("Show sync key").onClick();
  host.render({ status: { kind: "synced", at: Date.now() } });
  assert.equal(host.button("Hide sync key")["aria-expanded"], true);
  const plain = view("SignedIn", client);
  const before = focused.length;
  plain.render({ status: { kind: "synced", at: Date.now() } });
  assert.equal(focused.length, before, "a refresh, or opening Settings, moves nothing");
});

test("D8: Delete my account: Cancel focused first and back to the button that asked; the last step is an outlined error pill; no success before the server says so", async (t) => {
  const focused = page(t);
  const { client, calls } = stand({ deleteAccount: async () => (calls.push(["deleteAccount"]), { ok: false }) });
  const host = view("SignedIn", client);
  host.render({ status: { kind: "synced", at: Date.now() } });
  const opener = { focus: () => focused.push("opener") };
  host.button("Delete my account").onClick({ currentTarget: opener });
  let tree = host.render({ status: { kind: "synced", at: Date.now() } });
  assert.equal(focused.at(-1), "sync-confirm-cancel");
  const last = all(tree, "button").filter((b) => b.children === "Delete my account").at(-1);
  assert.equal(last.className, "pill danger");
  host.button("Cancel").onClick();
  tree = host.render({ status: { kind: "synced", at: Date.now() } });
  assert.equal(focused.at(-1), "opener");
  host.button("Delete my account").onClick({ currentTarget: opener });
  tree = host.render({ status: { kind: "synced", at: Date.now() } });
  await all(tree, "button").filter((b) => b.children === "Delete my account").at(-1).onClick();
  await settle();
  tree = host.render({ status: { kind: "synced", at: Date.now() } });
  assert.match(textOf(tree), /Delete your account and the copy on our server\?/, "still asking: the server said no");
  assert.match(textOf(tree), /No connection/);
  // Sign out's question keeps its own button.
  host.button("Cancel").onClick();
  host.render({ status: { kind: "synced", at: Date.now() } });
  host.button("Sign out").onClick();
  tree = host.render({ status: { kind: "synced", at: Date.now() } });
  assert.equal(all(tree, "button").filter((b) => b.children === "Sign out").at(-1).className, "pill primary");
});

test("D8: the key breaks at its hyphens, nothing pushes the sheet sideways, actions wrap 8px apart", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const rule = (selector: string) => {
    const at = css.indexOf(`\n${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf("\n}", at)).replace(/\s+/g, " ");
  };
  const key = rule(".sync-key-text");
  assert.match(key, /font: 17px ui-monospace/);
  assert.doesNotMatch(key, /break-all/);
  assert.match(key, /overflow-wrap: anywhere;/);
  assert.match(key, /user-select: all;/);
  assert.match(rule(".sync-form > label:not(.settings-toggle)"), /overflow-wrap: anywhere;/);
  assert.match(rule(".sync-form > *,\n.sync-group > *"), /min-width: 0;/);
  assert.match(rule(".sync-group .move-actions"), /flex-wrap: wrap; gap: 8px;/);
  assert.match(rule(".sync-copy-error"), /font-size: 14px; color: var\(--error\);/);
  assert.match(rule(".pill.danger"), /border-color: var\(--error\); background: var\(--bg\); color: var\(--error\);/);
});

test("D8: turning on tells the group before the client answers (it may switch to the status first), and takes it back on failure", async (t) => {
  page(t);
  const told: boolean[] = [];
  let finish: (v: unknown) => void = () => {};
  const { client } = stand({ verifyCode: async () => ({ ok: true, next: "enter-key" }), turnOnExisting: () => new Promise((r) => (finish = r)) });
  const host = view("TurnOn", client);
  host.render({ onTurningOn: (trying: boolean) => told.push(trying) });
  host.button("Turn on sync").onClick();
  let tree = host.render({ onTurningOn: (trying: boolean) => told.push(trying) });
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({ onTurningOn: (trying: boolean) => told.push(trying) });
  await all(tree, "form")[0].onSubmit(submit);
  tree = host.render({ onTurningOn: (trying: boolean) => told.push(trying) });
  all(tree, "input")[1].onChange({ target: { value: "WRONG" } });
  tree = host.render({ onTurningOn: (trying: boolean) => told.push(trying) });
  void all(tree, "form")[0].onSubmit(submit);
  assert.deepEqual(told, [true], "before the answer");
  finish({ ok: false, error: "wrong-key" });
  await settle();
  assert.deepEqual(told, [true, false]);
});

// Review of v0.9.1 (D8): a failed delete left focus on the page and its error behind after Cancel.

function deletePage(t: TestContext, focusStays: "lost" | "elsewhere") {
  const focused: string[] = [];
  const body = {};
  const doc = {
    body,
    activeElement: body as object | null,
    getElementById: (id: string) => ({ focus: () => focused.push(id) }),
  };
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  t.after(() => (saved ? Object.defineProperty(globalThis, "document", saved) : Reflect.deleteProperty(globalThis, "document")));
  let answer: ((r: { ok: boolean }) => void) | null = null;
  const { client, calls } = stand({ deleteAccount: () => (calls.push(["deleteAccount"]), new Promise((resolve) => (answer = resolve))) });
  const host = view("SignedIn", client);
  const status = { kind: "synced", at: Date.now() };
  let tree = host.render({ status });
  host.button("Delete my account").onClick({ currentTarget: { focus: () => focused.push("opener") } });
  tree = host.render({ status });
  const final = () => all(tree, "button").filter((b) => b.children === "Delete my account").at(-1);
  const alerts = () => all(tree, "p").filter((p) => p.className === "settings-note").map((p) => textOf(p.children));
  return {
    focused,
    calls,
    alerts,
    render: () => (tree = host.render({ status })),
    async send() {
      const done = final().onClick();
      tree = host.render({ status });
      // The disabled button dropped focus to the page, or the rider moved it on.
      doc.activeElement = focusStays === "lost" ? body : { id: "sync-now" };
      return done;
    },
    fail: async () => {
      answer!({ ok: false });
      await settle();
      tree = host.render({ status });
    },
  };
}

test("D8 review: a failed delete gives focus back to Cancel when the page had it, and says why", async (t) => {
  const p = deletePage(t, "lost");
  assert.deepEqual(p.focused, ["sync-confirm-cancel"], "asked: Cancel first");
  const sending = p.send();
  await p.fail();
  await sending;
  assert.deepEqual(p.focused, ["sync-confirm-cancel", "sync-confirm-cancel"], "back on Cancel, enabled again");
  assert.deepEqual(p.alerts(), ["No connection. Try again when you're online."]);
  assert.equal(all(p.render(), "button").find((b) => b.id === "sync-confirm-cancel").disabled, false);
});

test("D8 review: focus the rider moved elsewhere during the delete stays there", async (t) => {
  const p = deletePage(t, "elsewhere");
  const sending = p.send();
  await p.fail();
  await sending;
  assert.deepEqual(p.focused, ["sync-confirm-cancel"], "only the first, when asked");
});

test("D8 review: the deletion error goes on Cancel and when a retry starts; signed in throughout, Cancel back to the opener", async (t) => {
  const p = deletePage(t, "lost");
  let sending = p.send();
  await p.fail();
  await sending;
  assert.equal(p.alerts().length, 1);
  sending = p.send();
  assert.deepEqual(p.alerts(), [], "a retry starts clean");
  await p.fail();
  await sending;
  assert.equal(p.alerts().length, 1, "and says it again if it fails again");
  assert.deepEqual(p.calls.filter((c) => c[0] === "deleteAccount").length, 2);
  all(p.render(), "button").find((b) => b.id === "sync-confirm-cancel").onClick();
  p.render();
  assert.deepEqual(p.alerts(), [], "Cancel takes the error away");
  assert.equal(p.focused.at(-1), "opener", "and goes back to Delete my account");
  assert.match(textOf(p.render()), /^Synced · /, "still signed in");
});

test("D8 review: the key's letters 0.02em apart, so all seven groups fit one line at 430px in WebKit; the rest as it was", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const rule = css.slice(css.indexOf(".sync-key-text {"), css.indexOf("}", css.indexOf(".sync-key-text {")));
  assert.match(rule, /letter-spacing: 0\.02em;/);
  assert.match(rule, /font: 17px ui-monospace, SFMono-Regular, Menlo, monospace;/);
  assert.match(rule, /overflow-wrap: anywhere;/);
  assert.match(rule, /user-select: all;/);
  assert.doesNotMatch(rule, /white-space: nowrap|break-all/, "never forced onto one line");
});
