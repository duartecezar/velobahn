// D5: a sheet asked to give focus back does so on closing: to the button that opened it when it is
// still there, else to the one named (the Settings gear, or Find route). Other sheets are unchanged.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { componentHarness } from "./component-harness";

class FakeElement {
  focused = 0;
  isConnected: boolean;
  constructor(isConnected = true) {
    this.isConnected = isConnected;
  }
  focus() {
    this.focused++;
  }
}

function page(t: TestContext, active: FakeElement | null) {
  const body = new FakeElement();
  const saved = ["document", "HTMLElement"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: active ?? body, body } });
  t.after(() => saved.forEach(([key, old]) => (old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key))));
  return body;
}

function open(returnFocus?: () => FakeElement | null) {
  const host = componentHarness("Sheet", "Sheet");
  host.render({ label: "Report a problem", onClose() {}, returnFocus, children: null });
  return host;
}

test("D5: closing gives focus back to the button that opened the sheet", (t) => {
  const opener = new FakeElement();
  page(t, opener);
  const gear = new FakeElement();
  open(() => gear).unmount();
  assert.equal(opener.focused, 1);
  assert.equal(gear.focused, 0);
});

test("D5: that button gone, focus goes where the sheet's opener says (the gear, or Find route)", (t) => {
  const opener = new FakeElement();
  page(t, opener);
  const gear = new FakeElement();
  const host = open(() => gear);
  opener.isConnected = false;
  host.unmount();
  assert.equal(gear.focused, 1);
});

test("D5: nothing focused when it opened (the page itself): the named button", (t) => {
  page(t, null);
  const findRoute = new FakeElement();
  open(() => findRoute).unmount();
  assert.equal(findRoute.focused, 1);
});

test("a sheet not asked to (History, Saved places, Settings) moves no focus on closing", (t) => {
  const opener = new FakeElement();
  page(t, opener);
  open().unmount();
  assert.equal(opener.focused, 0);
});
