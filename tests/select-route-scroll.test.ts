// Review of v0.9.1 (D10/D11): at 375 × 667, Tab from Find route to Fastest and press Left: Most
// cycling took focus, then the third card scrolled into view and pushed the focused radio up to
// y=210, above the planner's top at y=266. While a Select route radio has keyboard focus, the scroll
// to the selected card stops where the whole 44px radio stays in the panel (the radio first when both
// can't fit): one scroll, in one jump with less motion. Without that focus, nothing changes.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { keepInViewScroll, scrollToSelected } from "../lib/select-route-scroll";

const span = (top: number, height: number) => ({ top, bottom: top + height });
const PANEL = span(266, 401); // the planner sheet at 375 × 667

test("the review's case: the third card below, the radio near the top: the scroll stops with the radio still whole", () => {
  const radio = span(300, 44);
  const card = span(600, 300);
  const delta = keepInViewScroll(PANEL, card, radio);
  assert.equal(delta, 34, "not the 233 px 'nearest' would take");
  assert.ok(radio.top - delta >= PANEL.top && radio.bottom - delta <= PANEL.bottom, "the whole radio stays in the panel");
});

test("nothing in the way: the same as 'nearest'", () => {
  const radio = span(280, 44);
  assert.equal(keepInViewScroll(PANEL, span(400, 100), radio), 0, "already in view: no scroll");
  assert.equal(keepInViewScroll(PANEL, span(600, 100), span(500, 44)), 33, "below: its bottom to the panel's bottom");
  assert.equal(keepInViewScroll(PANEL, span(200, 100), span(500, 44)), -66, "above: its top to the panel's top");
});

test("a card taller than the panel: its top, unless that loses the radio", () => {
  assert.equal(keepInViewScroll(PANEL, span(500, 600), span(450, 44)), 184, "radio still whole at 266");
  assert.equal(keepInViewScroll(PANEL, span(500, 600), span(300, 44)), 34);
});

test("a card above, the radio near the bottom: the scroll up stops before the radio leaves at the bottom", () => {
  const radio = span(600, 44);
  const delta = keepInViewScroll(PANEL, span(100, 100), radio);
  assert.equal(delta, -23);
  assert.ok(radio.bottom - delta <= PANEL.bottom);
});

// --- The wiring -------------------------------------------------------------------------------------

function page(t: TestContext, focused: "select-route" | "how" | "header") {
  const calls: string[] = [];
  const rect = (r: { top: number; bottom: number }) => () => r;
  const panel = { getBoundingClientRect: rect(PANEL), scrollBy: (o: ScrollToOptions) => calls.push(`panel.scrollBy ${JSON.stringify(o)}`) };
  const card = {
    getBoundingClientRect: rect(span(600, 300)),
    closest: (s: string) => (s === ".panel" ? panel : null),
    scrollIntoView: (o: ScrollIntoViewOptions) => calls.push(`card.scrollIntoView ${JSON.stringify(o)}`),
  };
  const groups: Record<string, string> = { "select-route": '[role="radiogroup"][aria-labelledby="show-first-label"]', how: '[role="radiogroup"][aria-label="How"]', header: "" };
  const active = {
    getAttribute: (name: string) => (name === "role" && focused !== "header" ? "radio" : null),
    closest: (s: string) => (s === groups[focused] ? {} : null),
    getBoundingClientRect: rect(span(300, 44)),
  };
  const old = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { activeElement: active } });
  t.after(() => (old ? Object.defineProperty(globalThis, "document", old) : Reflect.deleteProperty(globalThis, "document")));
  const list = { querySelector: (s: string) => (s === ".itinerary.selected" ? card : null) } as unknown as Pick<Element, "querySelector">;
  return { list, calls };
}

test("a Select route radio focused: one limited scroll of the panel, smooth; in one jump with less motion", (t) => {
  const p = page(t, "select-route");
  scrollToSelected(p.list, false);
  scrollToSelected(p.list, true);
  assert.deepEqual(p.calls, ['panel.scrollBy {"top":34,"behavior":"smooth"}', 'panel.scrollBy {"top":34,"behavior":"instant"}']);
});

test("the group not focused (a card header, another radio group): the card scrolls into view as before", (t) => {
  for (const focused of ["header", "how"] as const) {
    const p = page(t, focused);
    scrollToSelected(p.list, false);
    scrollToSelected(p.list, true);
    assert.deepEqual(p.calls, ['card.scrollIntoView {"block":"nearest","behavior":"smooth"}', 'card.scrollIntoView {"block":"nearest","behavior":"instant"}'], focused);
  }
});
