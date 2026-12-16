// Spoken get-off alerts (v0.5.3): "Get off at the next station, X." as the train leaves the stop
// before, "Get off now, X." on arriving, each once per ride, never while paused, never late from a
// hidden page, again for the next train after a miss; the voice mocked. Public stations (S+U
// Alexanderplatz to S Karlshorst on the S3); the times, the trains and the bike legs are made up.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg, OtherTrain } from "../lib/contract";
import type { LonLat } from "../lib/geo";
import { DEFAULT_SETTINGS, parseSettings, spokenAlertsOn, withSpokenAlerts } from "../lib/settings";
import { getOffNowText, nextStationText, phraseOf, rideKey, SPEAK_WITHIN_MS, SpokenAlerts, spokenStationName } from "../lib/spoken-alerts";
import { tripScreen } from "./trip-screen";

const clock = (hhmmss: string) => Date.parse(`2026-12-07T${hhmmss}+01:00`);
const iso = (hhmmss: string) => new Date(clock(hhmmss)).toISOString();
const ALEXANDERPLATZ: LonLat = [13.411267, 52.521508];
const JANNOWITZ: LonLat = [13.418027, 52.515503];
const OSTBAHNHOF: LonLat = [13.435089, 52.510335];
const WARSCHAUER: LonLat = [13.449157, 52.505768];
const OSTKREUZ: LonLat = [13.469221, 52.503116];
const KARLSHORST: LonLat = [13.525853, 52.481111];
const START: LonLat = [13.392, 52.521];
const END: LonLat = [13.536, 52.474];
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });
const s3 = (stops: boolean): Leg => ({
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S3",
  headsign: "Erkner",
  from: station("S+U Alexanderplatz Bhf (Berlin)", ALEXANDERPLATZ),
  to: station("S Karlshorst (Berlin)", KARLSHORST),
  startTime: iso("15:28:00"),
  endTime: iso("15:45:00"),
  durationSec: 17 * 60,
  geometry: [ALEXANDERPLATZ, JANNOWITZ, OSTBAHNHOF, WARSCHAUER, OSTKREUZ, KARLSHORST],
  ...(stops
    ? {
        stops: [
          { ...station("S+U Jannowitzbrücke", JANNOWITZ), departure: iso("15:30:00") },
          { ...station("S Ostbahnhof", OSTBAHNHOF), departure: iso("15:32:00") },
          { ...station("S+U Warschauer Str.", WARSCHAUER), departure: iso("15:35:00") },
          { ...station("S Ostkreuz", OSTKREUZ), departure: iso("15:37:00") },
        ],
      }
    : {}),
  realTime: true,
});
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
const route = (stops = true): Itinerary => ({
  startTime: iso("15:20:00"),
  endTime: iso("15:54:00"),
  durationSec: 34 * 60,
  transfers: 0,
  legs: [
    bike(START, ALEXANDERPLATZ, "15:20:00", "15:26:00", "Office", "S+U Alexanderplatz"),
    s3(stops),
    bike(KARLSHORST, END, "15:45:00", "15:54:00", "S Karlshorst", "Musterstraße 1"),
  ],
});
const IN_STATION: LonLat = [13.4112, 52.5216];
const ON_PLATFORM: LonLat = [13.4113, 52.5214];
const NEAR_JANNOWITZ: LonLat = [13.4135, 52.5195];
const PAST_OSTKREUZ: LonLat = [13.49, 52.495];
const said = (h: { spoken: { text: string }[] }) => h.spoken.map((s) => s.text);

function setup(t: TestContext, o: { stops?: boolean; trains?: OtherTrain[]; settings?: typeof DEFAULT_SETTINGS } = {}) {
  const screen = tripScreen(t, {
    itinerary: route(o.stops ?? true),
    destination: { ...station("Musterstraße 1", END), id: "end", kind: "address" },
    startMs: clock("15:20:00"),
    trains: o.trains,
    settings: o.settings,
  });
  return { ...screen, at: (hhmmss: string) => screen.at(clock(hhmmss)) };
}

test("the phrases: the station's short name, without S+U; the next station, then now", () => {
  assert.equal(spokenStationName("S+U Frankfurter Allee (Berlin)"), "Frankfurter Allee");
  assert.equal(spokenStationName("S Ostkreuz Bhf (Berlin)"), "Ostkreuz");
  assert.equal(spokenStationName("U Paulsternstraße"), "Paulsternstraße");
  assert.equal(spokenStationName("Berlin Hbf"), "Berlin Hbf");
  assert.equal(nextStationText("S Ostkreuz"), "Get off at the next station, Ostkreuz.");
  assert.equal(getOffNowText("S Karlshorst (Berlin)"), "Get off now, Karlshorst.");
  const leg = s3(true);
  assert.deepEqual(phraseOf({ kind: "get-off", leg, here: false }), { kind: "next", text: "Get off at the next station, Karlshorst." });
  assert.deepEqual(phraseOf({ kind: "get-off", leg, here: true }), { kind: "now", text: "Get off now, Karlshorst." });
  // Stops still ahead: nothing yet. None in between: the next station as soon as it leaves.
  assert.equal(phraseOf({ kind: "on-train", leg, stopsLeft: 3, minutes: 10, arrivalMs: 0, located: true }), null);
  assert.equal(phraseOf({ kind: "on-train", leg: s3(false), stopsLeft: null, minutes: 10, arrivalMs: 0, located: true })?.kind, "next");
  // Not where only the timetable puts the train (owner, 2026-12-16).
  assert.equal(phraseOf({ kind: "on-train", leg: s3(false), stopsLeft: null, minutes: 10, arrivalMs: 0, located: false }), null);
  assert.equal(phraseOf({ kind: "waiting", leg, startMs: 0 }), null);
  assert.equal(phraseOf({ kind: "riding" }), null);
});

test("once per ride; arriving makes the next station old news; paused, nothing; hidden, only within a minute", () => {
  const next = { kind: "next" as const, text: "next" };
  const now = { kind: "now" as const, text: "now" };
  const shown = { paused: false, visible: true };
  const a = new SpokenAlerts();
  assert.equal(a.next("S3#0", next, 0, shown), "next");
  assert.equal(a.next("S3#0", next, 1000, shown), null, "once");
  assert.equal(a.next("S3#0", now, 2000, shown), "now");
  assert.equal(a.next("S3#0", now, 3000, shown), null);
  assert.equal(a.next("S3#1", next, 4000, shown), "next", "another ride: again");
  // Straight to arriving: only now, and the next station never after it.
  const b = new SpokenAlerts();
  assert.equal(b.next("r", now, 0, shown), "now");
  assert.equal(b.next("r", next, 1000, shown), null);
  // Paused: nothing said, nothing counted; after Resume, said if still current.
  const c = new SpokenAlerts();
  assert.equal(c.next("r", next, 0, { paused: true, visible: true }), null);
  assert.equal(c.next("r", next, 5 * 60_000, shown), "next");
  // Hidden: waits; seen again within the minute, said; later, let go.
  const d = new SpokenAlerts();
  assert.equal(d.next("r", next, 0, { paused: false, visible: false }), null);
  assert.equal(d.next("r", next, SPEAK_WITHIN_MS, shown), "next");
  assert.equal(d.next("r", now, 10_000, { paused: false, visible: false }), null);
  assert.equal(d.next("r", now, 10_000 + SPEAK_WITHIN_MS + 1, shown), null, "a minute late: never");
  assert.equal(rideKey("S3@15:28", undefined), "S3@15:28#0");
});

test("the setting: on unless switched off; settings stored before v0.5.3 have it on", () => {
  assert.equal(spokenAlertsOn(DEFAULT_SETTINGS), true);
  assert.equal(spokenAlertsOn(parseSettings({ bike: "normal", speedKmh: 13.3, avoid: [], ticket: "AB" })), true);
  const off = withSpokenAlerts(DEFAULT_SETTINGS, false);
  assert.equal(off.spokenAlerts, false);
  assert.equal(spokenAlertsOn(parseSettings(JSON.parse(JSON.stringify(off)))), false);
  assert.deepEqual(withSpokenAlerts(off, true), DEFAULT_SETTINGS, "on is stored as nothing");
  assert.equal(parseSettings({ spokenAlerts: "no" }).spokenAlerts, undefined);
});

test("trip screen: said as the train leaves Ostkreuz, and on arriving at Karlshorst, once each", async (t) => {
  const h = setup(t);
  await h.fix([13.4, 52.5212], 10, 4);
  await h.at("15:26:30");
  await h.fix(ON_PLATFORM, 15, 0);
  await h.at("15:28:20");
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  assert.match(h.text(), /Get off at S Karlshorst/);
  assert.deepEqual(said(h), [], "stops ahead: nothing yet");
  await h.at("15:38:00");
  await h.fix(PAST_OSTKREUZ, 15, 15);
  assert.deepEqual(said(h), ["Get off at the next station, Karlshorst."]);
  await h.at("15:39:00");
  await h.fix([13.5, 52.491], 15, 15);
  assert.equal(h.spoken.length, 1, "once");
  await h.at("15:44:50");
  await h.fix(KARLSHORST, 10, 2);
  assert.match(h.text(), /Get off here/);
  assert.deepEqual(said(h), ["Get off at the next station, Karlshorst.", "Get off now, Karlshorst."]);
  await h.at("15:45:20");
  await h.fix(KARLSHORST, 10, 0);
  assert.equal(h.spoken.length, 2);
});

test("trip screen: paused on the train, nothing; a hidden page doesn't burst out later", async (t) => {
  const h = setup(t);
  await h.fix([13.4, 52.5212], 10, 4);
  await h.at("15:28:20");
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  await h.click("Pause trip");
  await h.at("15:38:00");
  await h.fix(PAST_OSTKREUZ, 15, 15);
  assert.deepEqual(said(h), []);
  await h.click("Resume");
  await h.fix(PAST_OSTKREUZ, 15, 15);
  assert.deepEqual(said(h), ["Get off at the next station, Karlshorst."], "still current after Resume");
  // The phone locked while arriving: said within the minute if seen again, never two minutes on.
  h.visible(false);
  await h.at("15:44:50");
  await h.fix(KARLSHORST, 10, 2);
  await h.at("15:47:00");
  h.visible(true);
  await h.fix(KARLSHORST, 10, 0);
  assert.equal(h.spoken.length, 1);
});

test("trip screen: switched off in Settings, nothing is said", async (t) => {
  const h = setup(t, { settings: withSpokenAlerts(DEFAULT_SETTINGS, false) });
  await h.fix([13.4, 52.5212], 10, 4);
  await h.at("15:28:20");
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  await h.at("15:44:50");
  await h.fix(KARLSHORST, 10, 2);
  assert.match(h.text(), /Get off here/);
  assert.deepEqual(said(h), []);
});

test("trip screen: one stop, said as it leaves by a firm fix, never on a poor one; missed in the station, said for the next train", async (t) => {
  const train = (leaves: string, arrives: string): OtherTrain => ({
    line: "S3",
    mode: "SUBURBAN",
    time: iso(leaves),
    scheduledTime: iso(leaves),
    arrival: iso(arrives),
    cancelled: false,
  });
  const h = setup(t, { stops: false, trains: [train("15:28:00", "15:45:00"), train("15:38:00", "15:55:00")] });
  await h.fix([13.4, 52.5212], 10, 4);
  // A poor fix in the station hall: the timetable puts the rider on the train, as in print 07, but
  // only a firm fix says get off (owner, 2026-12-16): nothing is said.
  await h.at("15:27:40");
  await h.fix(IN_STATION, 180);
  await h.at("15:29:00");
  await h.fix(IN_STATION, 180);
  assert.match(h.text(), /Get off at S Karlshorst/);
  assert.deepEqual(said(h), []);
  // Still there 3 min after it left: missed, back to waiting.
  await h.at("15:31:05");
  await h.fix(IN_STATION, 180);
  assert.match(h.text(), /Train in 7 min/);
  // Off with the 15:38: another ride, said again.
  await h.at("15:37:50");
  await h.fix(ON_PLATFORM, 15, 0);
  await h.at("15:38:20");
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  assert.match(h.text(), /Get off at S Karlshorst/);
  assert.deepEqual(said(h), ["Get off at the next station, Karlshorst."]);
});


test("speech is cancelled immediately on hide, setting off, and End, even before unmount", async (t) => {
  const h = setup(t, { stops: false });
  await h.at("15:28:20");
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  assert.equal(h.spoken.length, 1);
  h.speech.talking = false; // said to its end
  const stops = h.speech.stops;
  h.visible(false);
  assert.equal(h.speech.stops, stops + 1);
  h.visible(true);
  h.settings(withSpokenAlerts(DEFAULT_SETTINGS, false));
  await h.at("15:28:21");
  assert.equal(h.speech.stops, stops + 2);
  h.settings(DEFAULT_SETTINGS);
  await h.click("End");
  await h.click("End now");
  assert.equal(h.ended(), 1);
  assert.equal(h.speech.stops, stops + 3);
  h.event("touchend");
  assert.equal(h.speech.primes, 0, "no priming after End");
  await h.at("15:44:50");
  await h.fix(KARLSHORST, 10, 2);
  assert.equal(h.spoken.length, 1, "no arrival phrase after End");
});

test("the first trip touch cannot queue even a silent phrase while paused", async (t) => {
  const h = setup(t);
  await h.click("Pause trip");
  h.event("touchend");
  assert.equal(h.speech.primes, 0);
  await h.click("Resume");
  assert.equal(h.speech.primes, 1);
  const stops = h.speech.stops;
  h.unmount();
  assert.ok(h.speech.stops > stops);
});

test("a phrase cut off by hiding the page is said again on return within its minute, once a fresh fix confirms it", async (t) => {
  const h = setup(t, { stops: false });
  await h.at("15:28:20");
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  assert.deepEqual(said(h), ["Get off at the next station, Karlshorst."]);
  // The phone locked half way through the phrase.
  h.visible(false);
  await h.at("15:28:47");
  h.visible(true);
  // Back, the last fix is 27 s old: nothing until a fresh one confirms where the train is (owner, 2026-12-16).
  await h.at("15:28:53");
  assert.deepEqual(said(h), ["Get off at the next station, Karlshorst."]);
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  assert.deepEqual(said(h), ["Get off at the next station, Karlshorst.", "Get off at the next station, Karlshorst."]);
  // Said to its end this time: hiding and coming back says nothing more.
  h.speech.talking = false;
  h.visible(false);
  await h.at("15:28:57");
  h.visible(true);
  await h.at("15:29:03");
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  assert.equal(h.spoken.length, 2);
});

test("a phrase cut off by hiding the page is let go when the page comes back after its minute", async (t) => {
  const h = setup(t, { stops: false });
  await h.at("15:28:20");
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  h.visible(false);
  await h.at("15:29:27");
  h.visible(true);
  await h.at("15:29:33");
  assert.equal(h.spoken.length, 1);
});

test("again: a cut-off phrase is due again within the minute it first came, never after", () => {
  const alerts = new SpokenAlerts();
  const phrase = { kind: "next" as const, text: nextStationText("S Karlshorst (Berlin)") };
  const shown = { paused: false, visible: true };
  assert.equal(alerts.next("r", phrase, 0, shown), phrase.text);
  assert.equal(alerts.next("r", phrase, 1000, shown), null);
  alerts.again("r", "next");
  assert.equal(alerts.next("r", phrase, 30_000, shown), phrase.text);
  alerts.again("r", "next");
  assert.equal(alerts.next("r", phrase, SPEAK_WITHIN_MS + 1, shown), null);
});

test("screen readers: one sentence per moment on the train, also with Spoken alerts off; paused once", async (t) => {
  const h = setup(t, { settings: withSpokenAlerts(DEFAULT_SETTINGS, false) });
  // On the platform as the train leaves; the next fix puts the rider on it, with its count. (By the
  // timetable alone, the sentence would come without one, and stay so.)
  await h.at("15:27:40");
  await h.fix(ON_PLATFORM, 10, 0);
  await h.at("15:28:05");
  await h.fix(ON_PLATFORM, 10, 0);
  await h.at("15:28:20");
  await h.fix(NEAR_JANNOWITZ, 15, 9);
  assert.equal(h.announced(), "Get off at Karlshorst. 5 stops left.");
  // Fewer stops left is no new instruction: the region keeps its sentence.
  await h.at("15:31:00");
  await h.fix(OSTBAHNHOF, 15, 15);
  assert.match(h.text(), /[0-4] stops ·/, "the banner counts down");
  assert.equal(h.announced(), "Get off at Karlshorst. 5 stops left.");
  // Underground, the fix grows old: no count from the timetable, the station and its arrival time.
  await h.at("15:31:30");
  assert.doesNotMatch(h.text(), /stops? ·/);
  assert.match(h.text(), /Get off at S Karlshorst[^]*min · arr\. \d\d:\d\d/);
  await h.at("15:38:00");
  await h.fix(PAST_OSTKREUZ, 15, 15);
  assert.equal(h.announced(), "Get off at the next station, Karlshorst.");
  await h.click("Pause trip");
  assert.equal(h.announced(), "Trip paused.");
  await h.click("Resume");
  await h.fix(PAST_OSTKREUZ, 15, 15);
  assert.equal(h.announced(), "Get off at the next station, Karlshorst.", "the current instruction again after Resume");
  assert.equal(h.spoken.length, 0, "Spoken alerts off: nothing said aloud");
});
