// Settings → My bike ticket's "Notify me the day before and on the last day" (components/
// TicketPush.tsx, v0.6): not shown where it can't work; off, on, an iPhone in the browser, and a
// refusal, each as the roadmap worded it. The notifications client is a stand-in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { componentHarness } from "./component-harness";

const LABEL = "Notify me the day before and on the last day";
const NOT_INSTALLED = "To get notifications on iPhone, add Velobahn to your Home Screen: tap Share, then Add to Home Screen.";
const DENIED = "Notifications are off for Velobahn. Turn them on in your phone's Settings → Notifications.";

function textOf(node: any): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  return textOf(node.props?.children);
}
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function view(client: Record<string, unknown> | null) {
  const calls: unknown[][] = [];
  const stand = client && {
    offered: async () => true,
    isOn: () => false,
    turnOn: async (end: string) => (calls.push(["on", end]), { ok: true }),
    turnOff: async () => void calls.push(["off"]),
    ...client,
  };
  const host = componentHarness("TicketPush", "TicketPush", { "@/lib/ticket-push": { ticketPush: () => stand } });
  return { host, calls };
}

test("not offered (no push in this browser, or not set up on our server): nothing shown", async () => {
  const none = view(null);
  assert.equal(none.host.render({ ticketTo: "2027-01-15" }), null);
  const off = view({ offered: async () => false });
  off.host.render({ ticketTo: "2027-01-15" });
  await settle();
  assert.equal(off.host.render({ ticketTo: "2027-01-15" }), null);
});

test("off, then on: the tap turns it on for the ticket's end date; tapped again, off", async () => {
  const { host, calls } = view({});
  host.render({ ticketTo: "2027-01-15" });
  await settle();
  let tree = host.render({ ticketTo: "2027-01-15" });
  assert.equal(textOf(tree), LABEL);
  const box = () => host.find("input");
  assert.equal(box().checked, false);
  await box().onChange({ target: { checked: true } });
  await settle();
  tree = host.render({ ticketTo: "2027-01-15" });
  assert.deepEqual(calls, [["on", "2027-01-15"]]);
  assert.equal(box().checked, true);
  await box().onChange({ target: { checked: false } });
  await settle();
  host.render({ ticketTo: "2027-01-15" });
  assert.deepEqual(calls.at(-1), ["off"]);
  assert.equal(box().checked, false);
});

test("already on: shown on", async () => {
  const { host } = view({ isOn: () => true });
  host.render({ ticketTo: "2027-01-15" });
  await settle();
  host.render({ ticketTo: "2027-01-15" });
  assert.equal(host.find("input").checked, true);
});

test("an iPhone in the browser: stays off and says to add the app; refused: stays off and says where to turn them on", async () => {
  for (const [why, text] of [["not-installed", NOT_INSTALLED], ["denied", DENIED]] as const) {
    const { host } = view({ turnOn: async () => ({ ok: false, why }) });
    host.render({ ticketTo: "2027-01-15" });
    await settle();
    host.render({ ticketTo: "2027-01-15" });
    await host.find("input").onChange({ target: { checked: true } });
    await settle();
    const tree = host.render({ ticketTo: "2027-01-15" });
    assert.equal(host.find("input").checked, false, why);
    assert.equal(textOf(tree), LABEL + text);
  }
});

// D7 (v0.9.1) replaces the silent failure: it stays off and says so, beside the switch.
const FAILED = "Couldn't turn on notifications. Check your connection and try again.";

test("D7: failed for another reason (no connection, or the client threw): stays off and says so, as an alert tied to the switch", async () => {
  for (const turnOn of [async () => ({ ok: false, why: "failed" }), async () => Promise.reject(new Error("network"))]) {
    const { host } = view({ turnOn });
    host.render({ ticketTo: "2027-01-15" });
    await settle();
    host.render({ ticketTo: "2027-01-15" });
    await host.find("input").onChange({ target: { checked: true } });
    await settle();
    const tree = host.render({ ticketTo: "2027-01-15" });
    assert.equal(host.find("input").checked, false);
    assert.equal(textOf(tree), LABEL + FAILED);
    const alert = findAlert(tree);
    assert.equal(alert.role, "alert");
    assert.equal(alert.className, "settings-note");
    assert.equal(host.find("input")["aria-describedby"], alert.id);
  }
});

function findAlert(node: any): any {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) return node.map(findAlert).find(Boolean) ?? null;
  if (node.props?.role === "alert") return node.props;
  return findAlert(node.props?.children);
}

test("D7: a switch; while it works it can't be tapped and says 'Updating notifications…' once; the next try clears old help", async () => {
  let finish: (r: unknown) => void = () => {};
  let answers = [{ ok: false, why: "denied" }];
  const { host } = view({ turnOn: () => (answers.length ? Promise.resolve(answers.shift()) : new Promise((r) => (finish = r))) });
  host.render({ ticketTo: "2027-01-15" });
  await settle();
  host.render({ ticketTo: "2027-01-15" });
  assert.equal(host.find("input").role, "switch");
  assert.equal(host.find("input")["aria-describedby"], undefined, "no help yet");
  await host.find("input").onChange({ target: { checked: true } });
  await settle();
  let tree = host.render({ ticketTo: "2027-01-15" });
  assert.equal(textOf(tree), LABEL + DENIED);
  // The second try: the old help goes at once, and the switch waits.
  void host.find("input").onChange({ target: { checked: true } });
  tree = host.render({ ticketTo: "2027-01-15" });
  assert.equal(host.find("input").disabled, true);
  assert.equal(textOf(tree), LABEL + "Updating notifications\u2026");
  finish({ ok: true });
  await settle();
  tree = host.render({ ticketTo: "2027-01-15" });
  assert.equal(host.find("input").checked, true);
  assert.equal(host.find("input").disabled, false);
  assert.equal(textOf(tree), LABEL, "said once, then silent");
  answers = [];
});
