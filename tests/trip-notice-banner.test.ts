// The trip banner's notice (v0.9.0, design decision D2): More stays where it is and turns into Less,
// OK dismisses; the notice is no live region, the trip's announcer says it once, after the current
// instruction, never the operator's words, never again on More, Less, OK, the clock or a fix. The
// banner never grows past the map toggles: one scroll area, the actions pinned inside the notice.
// Public stations (S Westend to S+U Gesundbrunnen on the S41); the times and the notices are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { DEFAULT_SETTINGS } from "../lib/settings";
import { TripAnnouncer } from "../lib/trip-announce";
import type { TrainNotice } from "../lib/train-notices";
import type { TrainCheck } from "../lib/train-status";
import { tripScreen } from "./trip-screen";

const clock = (hhmm: string) => Date.parse(`2027-01-12T${hhmm}:00+01:00`);
const iso = (hhmm: string) => new Date(clock(hhmm)).toISOString();
const START: LonLat = [13.2849, 52.5208];
const WESTEND: LonLat = [13.28476, 52.51814];
const GESUNDBRUNNEN: LonLat = [13.38833, 52.54886];
const MAUERPARK: LonLat = [13.4026, 52.5433];
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });
const S41: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S41",
  headsign: "Ringbahn S41",
  from: station("S Westend", WESTEND),
  to: station("S+U Gesundbrunnen", GESUNDBRUNNEN),
  startTime: iso("08:06"),
  endTime: iso("08:24"),
  durationSec: 18 * 60,
  geometry: [WESTEND, GESUNDBRUNNEN],
  realTime: true,
};
const bike = (from: LonLat, to: LonLat, start: string, end: string, fromName: string, toName: string): Leg => ({
  mode: "BIKE",
  from: station(fromName, from),
  to: station(toName, to),
  startTime: iso(start),
  endTime: iso(end),
  durationSec: (clock(end) - clock(start)) / 1000,
  geometry: [from, to],
  realTime: false,
});
const route: Itinerary = {
  startTime: iso("08:00"),
  endTime: iso("08:30"),
  durationSec: 30 * 60,
  transfers: 0,
  legs: [bike(START, WESTEND, "08:00", "08:03", "Spandauer Damm", "S Westend"), S41, bike(GESUNDBRUNNEN, MAUERPARK, "08:24", "08:30", "S+U Gesundbrunnen", "Mauerpark")],
};
const long = (word: string) => `${word} `.repeat(Math.ceil(280 / (word.length + 1))).slice(0, 279) + "…";
// Two long notices, distinct details, one without a date, one long unbroken word.
const NOTICES: TrainNotice[] = [
  { id: "1", summary: long("Bauarbeiten"), text: long("Ersatzverkehr"), modified: "2027-01-08T09:00:00.000Z" },
  { id: "2", summary: "x".repeat(280), text: long("Umleitung") },
];

const walk = (node: any, visit: (n: any) => void): void => {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  visit(node);
  walk(node.props?.children, visit);
};
const textOf = (node: any): string =>
  node == null || typeof node === "boolean" ? "" : typeof node !== "object" ? String(node) : Array.isArray(node) ? node.map(textOf).join("") : textOf(node.props?.children);

function setup(t: TestContext, check: TrainCheck, spoken = true, fromStart = false) {
  const screen = tripScreen(t, {
    itinerary: route,
    destination: { ...station("Mauerpark", MAUERPARK), id: "end", kind: "address" },
    startMs: clock("08:00"),
    settings: spoken ? DEFAULT_SETTINGS : { ...DEFAULT_SETTINGS, spokenAlerts: false },
    trainStatus: () => Promise.resolve(check),
    ...(fromStart ? { startNotice: { leg: S41, notices: check.notices ?? [], ...(check.replacementBus ? { replacementBus: true as const } : {}) } } : {}),
  });
  /** Every sentence put in the hidden region, in order: one per new node (its key). */
  const heard: string[] = [];
  let last: unknown = null;
  const listen = () => {
    walk(screen.tree(), (n) => {
      if (n.type === "div" && n.props?.role === "status" && n.props?.className === "sr-only") {
        const span = [n.props.children].flat().find((c: any) => c && typeof c === "object");
        if (span && span.key !== last) {
          last = span.key;
          heard.push(textOf(span));
        }
      }
    });
  };
  const notice = () => {
    let found: any = null;
    walk(screen.tree(), (n) => void (String(n.props?.className).includes("trip-notice") && n.props.className.startsWith("trip-note") && (found = n)));
    return found;
  };
  const toggle = () => {
    let found: any = null;
    walk(notice(), (n) => void (n.type === "button" && n.props["aria-expanded"] !== undefined && (found = n.props)));
    return found;
  };
  return { screen, heard, listen, notice, toggle };
}

test("D2: More turns into Less in the same place, says what it controls, shows each distinct detail; Less hides them; OK dismisses", async (t) => {
  const h = setup(t, { status: "running", notices: NOTICES });
  await h.screen.fix(START);
  const n = h.notice();
  assert.ok(n, "the notice");
  assert.equal(n.props.role, undefined, "not a live region: it holds buttons");
  assert.match(textOf(n), /Notice for the S41 at S Westend/);
  assert.match(textOf(n), /Updated 8 Jan/);
  assert.equal((textOf(n).match(/Updated/g) ?? []).length, 1, "no date, no 'Updated'");
  assert.doesNotMatch(textOf(n), /Ersatzverkehr|Umleitung/);
  let more = h.toggle();
  assert.equal(more.children, "More");
  assert.equal(more["aria-expanded"], false);
  let controlled = false;
  walk(n, (m) => void (m.props?.id === more["aria-controls"] && (controlled = true)));
  assert.ok(controlled, "aria-controls names the notice's items");
  more.onClick();
  await h.screen.settle();
  more = h.toggle();
  assert.equal(more.children, "Less", "the same button, now Less");
  assert.equal(more["aria-expanded"], true);
  assert.match(textOf(h.notice()), /Ersatzverkehr/);
  assert.match(textOf(h.notice()), /Umleitung/);
  more.onClick();
  await h.screen.settle();
  assert.equal(h.toggle().children, "More");
  assert.doesNotMatch(textOf(h.notice()), /Ersatzverkehr/);
  await h.screen.click("OK");
  assert.equal(h.notice(), null);
});

test("D2: the notice is said once by the trip's announcer, after the instruction; never on More, Less, OK, the clock or a fix; never the operator's words", async (t) => {
  const h = setup(t, { status: "running", notices: NOTICES }, false, true);
  await h.screen.settle();
  h.listen();
  assert.deepEqual(h.heard, ["Waiting for your location. Notice for the S41 at S Westend."], "the instruction first, then the notice");
  await h.screen.fix(START);
  h.listen();
  h.toggle().onClick();
  await h.screen.settle();
  h.listen();
  h.toggle().onClick();
  await h.screen.settle();
  h.listen();
  await h.screen.at(clock("08:01"));
  h.listen();
  await h.screen.fix([13.2846, 52.5195]);
  h.listen();
  await h.screen.click("OK");
  h.listen();
  assert.equal(h.heard.filter((s) => s.includes("Notice for")).length, 1, h.heard.join(" | "));
  assert.ok(h.heard.every((s) => !/Bauarbeiten|Ersatzverkehr|Umleitung|xxxx/.test(s)), "never the operator's words");
  assert.equal(h.screen.spoken.length, 0, "Spoken alerts off: nothing out loud");
  assert.doesNotMatch(h.screen.announced(), /Notice for/, "gone with OK from the region too");
});

test("D2: a notice found on the way is said once, on its own after the instruction already said", async (t) => {
  const h = setup(t, { status: "running", notices: NOTICES }, false);
  await h.screen.fix(START);
  h.listen();
  await h.screen.at(clock("08:01"));
  await h.screen.fix([13.2846, 52.5195]);
  h.listen();
  assert.deepEqual(h.heard.filter((s) => s.includes("Notice")), ["Notice for the S41 at S Westend."]);
});

test("D2: with Spoken alerts on, the phone says only the short line, once; the operator's prose never", async (t) => {
  const h = setup(t, { status: "running", notices: NOTICES }, true);
  await h.screen.fix(START);
  h.toggle().onClick();
  await h.screen.settle();
  await h.screen.click("OK");
  const said = h.screen.spoken.map((s) => s.text);
  assert.equal(said.filter((s) => s.startsWith("Notice")).length, 1);
  assert.ok(said.every((s) => !/Bauarbeiten|Ersatzverkehr|Umleitung|xxxx/.test(s)));
});

test("D2: a bus: said as 'Replacement bus instead of the S41. Bikes may not be allowed.', no More", async (t) => {
  const bus = setup(t, { status: "unknown", replacementBus: true }, false, true);
  await bus.screen.settle();
  bus.listen();
  assert.deepEqual(bus.heard, ["Waiting for your location. Replacement bus instead of the S41. Bikes may not be allowed."]);
  assert.ok(bus.notice());
  assert.equal(bus.toggle(), null);
});

test("D2: a notice whose text is its summary has no More", async (t) => {
  const same = setup(t, { status: "running", notices: [{ id: "3", summary: "No Stop: S Westend", text: "No Stop: S Westend" }] });
  await same.screen.fix(START);
  assert.ok(same.notice());
  assert.equal(same.toggle(), null, "identical text: nothing more to show");
});

test("D2: the announcer: a notice once, after a new instruction or alone; held back notices wait; a resume says the instruction again, not the notice", () => {
  const a = new TripAnnouncer();
  const on = { paused: false, visible: true };
  const note = { key: "n1", text: "Notice for the S41 at S Westend." };
  assert.equal(a.next({ key: "ride:1", text: "Ride to S Westend." }, on, note), "Ride to S Westend. Notice for the S41 at S Westend.");
  assert.equal(a.next({ key: "ride:1", text: "Ride to S Westend." }, on, note), null, "not again");
  // Held while a cancellation has the floor (the caller passes none), then said alone.
  assert.equal(a.next(null, on, null), null);
  const later = { key: "n2", text: "Replacement bus instead of the S42. Bikes may not be allowed." };
  assert.equal(a.next({ key: "ride:1", text: "Ride to S Westend." }, on, later), later.text);
  // Hidden: nothing, and nothing used up.
  const third = { key: "n3", text: "Notice for the S7 at Ostkreuz." };
  assert.equal(a.next({ key: "ride:2", text: "Turn left." }, { paused: false, visible: false }, third), null);
  assert.equal(a.next({ key: "ride:2", text: "Turn left." }, on, third), "Turn left. Notice for the S7 at Ostkreuz.");
  // Paused, then resumed: the instruction again, the notices not.
  assert.equal(a.next({ key: "ride:2", text: "Turn left." }, { paused: true, visible: true }, third), "Trip paused.");
  assert.equal(a.next({ key: "ride:2", text: "Turn left." }, on, third), "Turn left.");
});

test("D2: the banner's room and its one scroll area; the notice's actions pinned on opaque amber; 'short' unpins them", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const rule = (selector: string) => {
    const at = css.indexOf(`\n${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf("\n}", at)).replace(/\s+/g, " ");
  };
  const banner = rule(".trip-banner");
  assert.match(
    banner,
    /max-height: min\( 60dvh, calc\( 100dvh - env\(safe-area-inset-top\) - env\(safe-area-inset-bottom\) - var\(--trip-bar-h, 106px\) - var\(--trip-question-space, 0px\) - 144px \) \);/,
  );
  assert.match(banner, /top: calc\(10px \+ env\(safe-area-inset-top\)\)/);
  assert.match(banner, /max-width: 560px/);
  assert.match(banner, /gap: 8px/);
  assert.match(banner, /overflow-y: auto/);
  assert.match(banner, /overscroll-behavior: contain/);
  assert.match(banner, /overflow-wrap: anywhere/);
  assert.match(banner, /scroll-padding-bottom: 60px/);
  assert.match(rule(".trip-banner > *"), /flex-shrink: 0/);
  const actions = rule(".trip-notice-actions");
  assert.match(actions, /position: sticky;.* bottom: -14px;/, "flush with the banner's edge, under its 14px padding");
  assert.match(banner, /padding: 14px 16px/);
  assert.match(actions, /background: #fef3c7/);
  assert.match(actions, /gap: 8px/);
  assert.match(rule(".trip-banner.short .trip-notice-actions"), /position: static/);
  assert.match(rule(".trip-note.warn"), /background: #fef3c7; color: #78350f;/);
  assert.match(rule(".trip-notice-actions button"), /min-width: 64px; min-height: 44px;/);
  assert.match(rule(".trip-notice-actions button:focus-visible"), /outline: 2px solid currentColor; outline-offset: -3px;/);
  assert.match(rule(".trip-notice .trip-notice-title"), /font-size: 16px; line-height: 1.25; font-weight: 700;/);
  assert.match(rule(".trip-notice"), /font-size: 15px; line-height: 1.35;/);
  assert.match(rule(".trip-notice-item"), /gap: 4px/);
  assert.match(rule(".trip-notice-items"), /gap: 8px/);
  const updated = rule(".trip-notice .trip-notice-updated");
  assert.match(updated, /font-size: 13px; line-height: 1.35;/);
  assert.doesNotMatch(updated, /opacity/, "the date at full opacity");
});

test("the line badge never splits its number (review of v0.9.0): one line, its column grows to it, the text beside it still wraps", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const rule = (selector: string) => {
    const at = css.indexOf(`\n${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf("\n}", at)).replace(/\s+/g, " ");
  };
  const badge = rule(".trip-line");
  assert.match(badge, /width: max-content;/);
  assert.match(badge, /white-space: nowrap;/);
  assert.match(badge, /overflow-wrap: normal;/);
  assert.match(rule(".trip-instruction:has(> .trip-line)"), /grid-template-columns: minmax\(56px, max-content\) minmax\(0, 1fr\);/);
  assert.match(rule(".trip-banner"), /overflow-wrap: anywhere/, "notices still wrap");
});
