// The installable app (lib/pwa.ts, v0.6): which phones get the "Add to Home Screen" hint (an iPhone
// or iPad in the browser, not the app already on the Home Screen), and where an address opens.
import assert from "node:assert/strict";
import { test } from "node:test";
import { installHintShown, isIos, openTarget } from "../lib/pwa";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1";
const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15";
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";

test("an iPhone or iPad, even an iPad that says it's a Mac; not Android, not a Mac", () => {
  assert.equal(isIos(IPHONE, 5), true);
  assert.equal(isIos(IPAD_AS_MAC, 5), true);
  assert.equal(isIos(IPAD_AS_MAC, 0), false, "a Mac has no touch screen");
  assert.equal(isIos(ANDROID, 5), false);
});

test("the hint: on an iPhone in the browser only, not once the app is on the Home Screen", () => {
  assert.equal(installHintShown({ userAgent: IPHONE, maxTouchPoints: 5, standalone: false }), true);
  assert.equal(installHintShown({ userAgent: IPHONE, maxTouchPoints: 5, standalone: true }), false);
  assert.equal(installHintShown({ userAgent: ANDROID, maxTouchPoints: 5, standalone: false }), false);
});

test("where an address (a notification's) opens: Settings at My bike ticket, or nothing in particular", () => {
  assert.equal(openTarget("/?settings=ticket"), "ticket");
  assert.equal(openTarget("https://velobahn.example.com/?settings=ticket&x=1"), "ticket");
  assert.equal(openTarget("/"), null);
  assert.equal(openTarget("/?settings=other"), null);
  assert.equal(openTarget("not a url at all ::"), null);
});
