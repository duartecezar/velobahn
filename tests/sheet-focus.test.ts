// D5 and the review of v0.9.0: a sheet asked to give focus back does so once it has closed, to the
// button that opened it, as tapped or pressed (taken from its event: WebKit doesn't focus a tapped
// button, so what has focus when the sheet opens says nothing), without scrolling the page. Only if
// that button is gone, to the fallback (the Settings gear, or Find route). Other sheets: unchanged.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { componentHarness } from "./component-harness";

class FakeElement {
  focused: (FocusOptions | undefined)[] = [];
  isConnected: boolean;
  constructor(isConnected = true) {
    this.isConnected = isConnected;
  }
  focus(options?: FocusOptions) {
    this.focused.push(options);
  }
}

function page(t: TestContext, active: FakeElement) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: active, body: active } });
  t.after(() => (saved ? Object.defineProperty(globalThis, "document", saved) : Reflect.deleteProperty(globalThis, "document")));
}

function open(returnFocus?: { opener: FakeElement | null; fallback: () => FakeElement | null }) {
  const host = componentHarness("Sheet", "Sheet");
  host.render({ label: "Report a problem", onClose() {}, returnFocus, children: null });
  return host;
}

for (const how of ["tapped (WebKit: the page has focus)", "pressed with the keyboard (the button has focus)"]) {
  test(`D5: opened by a button ${how}: closing (Cancel, Escape and Done all close it) gives focus back to that button, without scrolling`, (t) => {
    const opener = new FakeElement();
    const body = new FakeElement();
    page(t, how.startsWith("tapped") ? body : opener);
    const fallback = new FakeElement();
    open({ opener, fallback: () => fallback }).unmount();
    assert.deepEqual(opener.focused, [{ preventScroll: true }]);
    assert.equal(fallback.focused.length, 0);
    assert.equal(body.focused.length, 0);
  });
}

test("D5: the opener gone: the fallback, without scrolling either", (t) => {
  const opener = new FakeElement();
  page(t, new FakeElement());
  const gear = new FakeElement();
  const host = open({ opener, fallback: () => gear });
  opener.isConnected = false;
  host.unmount();
  assert.equal(opener.focused.length, 0);
  assert.deepEqual(gear.focused, [{ preventScroll: true }]);
});

test("D5: no opener known: the fallback", (t) => {
  page(t, new FakeElement());
  const findRoute = new FakeElement();
  open({ opener: null, fallback: () => findRoute }).unmount();
  assert.equal(findRoute.focused.length, 1);
});

test("a sheet not asked to (History, Saved places, Settings) moves no focus on closing", (t) => {
  const active = new FakeElement();
  page(t, active);
  open().unmount();
  assert.equal(active.focused.length, 0);
});
