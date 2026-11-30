// A train missed in its station (owner, 2026-11-30): with an S3 from S+U Alexanderplatz to S Karlshorst,
// the owner reached the station as the planned S3 left and took the next one, while the trip screen had
// already moved on to "Get off at S Karlshorst". Still in the boarding station 3 min after the train
// really left, the rider missed it: back to waiting, rolling on to the next train. Public stations;
// the times, the trains and the bike legs are made up.
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Itinerary, Leg, OtherTrain } from "../lib/contract";
import { formatClock } from "../lib/format";
import type { LonLat } from "../lib/geo";
import { fixTimeMs } from "../lib/trip";
import { inBoardingStation, leftAtMs, missedInStation, MISSED_IN_STATION_MS } from "../lib/trip-trains";
import { tripScreen } from "./trip-screen";

const clock = (hhmmss: string) => Date.parse(`2026-12-07T${hhmmss}+01:00`);
const iso = (hhmmss: string) => new Date(clock(hhmmss)).toISOString();

const ALEXANDERPLATZ: LonLat = [13.411267, 52.521508];
const JANNOWITZ: LonLat = [13.418027, 52.515503];
const OSTBAHNHOF: LonLat = [13.435089, 52.510335];
const WARSCHAUER: LonLat = [13.449157, 52.505768];
const OSTKREUZ: LonLat = [13.469221, 52.503116];
const KARLSHORST: LonLat = [13.525853, 52.481111];
// Made up: a start about 1.3 km west of the station, and an end 1 km south-east of S Karlshorst.
const START: LonLat = [13.392, 52.521];
const END: LonLat = [13.536, 52.474];
const station = (name: string, [lon, lat]: LonLat) => ({ name, lat, lon });

const s3: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S3",
  headsign: "Erkner",
  from: station("S+U Alexanderplatz", ALEXANDERPLATZ),
  to: station("S Karlshorst", KARLSHORST),
  startTime: iso("15:28:00"),
  endTime: iso("15:45:00"),
  durationSec: 17 * 60,
  geometry: [ALEXANDERPLATZ, JANNOWITZ, OSTBAHNHOF, WARSCHAUER, OSTKREUZ, KARLSHORST],
  stops: [
    { ...station("S+U Jannowitzbrücke", JANNOWITZ), departure: iso("15:30:00") },
    { ...station("S Ostbahnhof", OSTBAHNHOF), departure: iso("15:32:00") },
    { ...station("S+U Warschauer Str.", WARSCHAUER), departure: iso("15:35:00") },
    { ...station("S Ostkreuz", OSTKREUZ), departure: iso("15:37:00") },
  ],
  realTime: true,
};
const bike = (from: LonLat, to: LonLat, start: string, end: string): Leg => ({
  mode: "BIKE",
  from: station("Office", from),
  to: station("S+U Alexanderplatz", to),
  startTime: iso(start),
  endTime: iso(end),
  durationSec: (clock(end) - clock(start)) / 1000,
  geometry: [from, to],
  realTime: false,
});
const itinerary: Itinerary = {
  startTime: iso("15:20:00"),
  endTime: iso("15:54:00"),
  durationSec: 34 * 60,
  transfers: 0,
  legs: [bike(START, ALEXANDERPLATZ, "15:20:00", "15:26:00"), s3, bike(KARLSHORST, END, "15:45:00", "15:54:00")],
};
const train = (leaves: string, arrives: string, extra: Partial<OtherTrain> = {}): OtherTrain => ({
  line: "S3",
  mode: "SUBURBAN",
  time: iso(leaves),
  scheduledTime: iso(leaves),
  arrival: iso(arrives),
  cancelled: false,
  ...extra,
});
// The BVG's list for the S3 to S Karlshorst: ours, and the next one 10 min later.
const ours = train("15:28:00", "15:45:00");
const nextS3 = train("15:38:00", "15:55:00");
// Inside the station, a few metres from the stop; on the line between Jannowitzbrücke and Ostbahnhof.
const IN_STATION: LonLat = [13.4112, 52.5216];
const BETWEEN: LonLat = [13.4266, 52.5129];
const fixAt = (at: LonLat, hhmmss: string, accuracyM = 20) => ({ at, accuracyM, atMs: clock(hhmmss) });

test("missed: still in the boarding station 3 min after the train really left, never sooner", () => {
  const left = leftAtMs(s3, [ours, nextS3]);
  assert.equal(left, clock("15:28:00"));
  assert.equal(missedInStation(s3, left, fixAt(IN_STATION, "15:30:30"), clock("15:30:30")), false, "2½ min: not yet");
  assert.equal(missedInStation(s3, left, fixAt(IN_STATION, "15:31:00"), clock("15:31:00")), true);
  // A fix in a station hall is often poor: one centred in the station still can't be a train 3 min out.
  assert.equal(missedInStation(s3, left, fixAt(IN_STATION, "15:31:00", 180), clock("15:31:00")), true);
  assert.equal(missedInStation(s3, left, fixAt(IN_STATION, "15:31:00", 500), clock("15:31:00")), false, "too poor to tell");
  // The last fix, taken just after the train left, can't tell the train from the platform.
  assert.equal(missedInStation(s3, left, fixAt(IN_STATION, "15:28:40"), clock("15:33:00")), false);
  assert.equal(missedInStation(s3, left, null, clock("15:33:00")), false);
  // At the elevator down to the street, the station's own, the rider is there too.
  const elevator = { lat: 52.5228, lon: 13.413 };
  const atLift = fixAt([13.413, 52.5228], "15:32:00");
  assert.equal(inBoardingStation(s3, atLift), false);
  assert.equal(missedInStation(s3, left, atLift, clock("15:32:00"), elevator), true);
  assert.equal(MISSED_IN_STATION_MS, 3 * 60_000);
});

test("missed: a train held at the platform with a BVG delay hasn't left; the timetable alone would say so too soon", () => {
  const held = train("15:28:00", "15:45:00", { time: iso("15:34:00"), arrival: iso("15:51:00") });
  const left = leftAtMs(s3, [held, nextS3]);
  assert.equal(left, clock("15:34:00"), "the BVG's live time");
  const standing = fixAt(IN_STATION, "15:33:00");
  assert.equal(missedInStation(s3, left, standing, clock("15:33:00")), false);
  assert.equal(missedInStation(s3, clock("15:28:00"), standing, clock("15:33:00")), true, "by the timetable alone");
  assert.equal(missedInStation(s3, left, fixAt(IN_STATION, "15:36:30"), clock("15:36:30")), false);
  assert.equal(missedInStation(s3, left, fixAt(IN_STATION, "15:37:00"), clock("15:37:00")), true);
  // Another train than ours, boarded: its own departure counts.
  assert.equal(leftAtMs(s3, [held, nextS3], nextS3), clock("15:38:00"));
});

test("missed: a train stopped between stations, or at the next station, never is", () => {
  const left = clock("15:28:00");
  assert.equal(missedInStation(s3, left, fixAt(BETWEEN, "15:40:00", 10), clock("15:40:00")), false);
  assert.equal(missedInStation(s3, left, fixAt(JANNOWITZ, "15:40:00", 10), clock("15:40:00")), false);
});

function setup(t: TestContext, startAt: string) {
  const screen = tripScreen(t, {
    itinerary,
    destination: { ...station("Musterstraße 1", END), id: "end", kind: "address" },
    startMs: clock(startAt),
    trains: [ours, nextS3],
  });
  return { ...screen, at: (hhmmss: string) => screen.at(clock(hhmmss)) };
}

test("trip screen: reaching the station as the train leaves, a poor fix there, the clock moves on; 3 min later, the next train", async (t) => {
  const h = setup(t, "15:20:00");
  await h.fix([13.4, 52.5212], 10, 4);
  assert.match(h.text(), /Ride to S\+U Alexanderplatz/);
  // In the station hall the fixes turn poor: the trip goes by the timetable, as in a tunnel.
  await h.at("15:27:40");
  await h.fix(IN_STATION, 180);
  await h.at("15:29:00");
  await h.fix(IN_STATION, 180);
  assert.match(h.text(), /Get off at S Karlshorst/, "as on 30/11, before the fix");
  await h.at("15:31:05");
  await h.fix(IN_STATION, 180);
  const screen = h.text();
  assert.doesNotMatch(screen, /Get off at/);
  assert.match(screen, /Train in 7 min/);
  assert.match(screen, /Next to S Karlshorst · arr/);
  assert.match(screen, new RegExp(`You missed the S3 · next: S3 at ${formatClock(iso("15:38:00"))}`));
  // The arrival follows the next train: 15:55 at S Karlshorst, then 9 min by bike; 10 min later than planned.
  assert.match(screen, new RegExp(`${formatClock(iso("16:04:00"))} arrival · \\+10 min`));
  // Still there as it leaves: rolling on, as when letting trains go (v0.3.15).
  await h.at("15:39:00");
  await h.fix(IN_STATION, 180);
  assert.doesNotMatch(h.text(), /Get off at/);
});

test("trip screen: moving off after the miss, the train whose departure explains it wins", async (t) => {
  const h = setup(t, "15:20:00");
  await h.fix([13.4, 52.5212], 10, 4);
  await h.at("15:27:40");
  await h.fix(IN_STATION, 180);
  await h.at("15:31:05");
  await h.fix(IN_STATION, 180);
  assert.match(h.text(), /Train in 7 min/);
  // On the platform with a good fix, then off with the 15:38 S3.
  await h.at("15:37:50");
  await h.fix([13.4113, 52.5214], 15, 0);
  await h.at("15:38:20");
  await h.fix([13.4135, 52.5195], 15, 9);
  const screen = h.text();
  assert.match(screen, /Get off at S Karlshorst/);
  assert.doesNotMatch(screen, /You missed/);
  // On the 15:38: its arrival, not ours.
  assert.match(screen, new RegExp(`${formatClock(iso("16:04:00"))} arrival`));
});

test("paused, nothing changes; Resume in the station means waiting for the next train", async (t) => {
  const h = setup(t, "15:20:00");
  await h.fix([13.4, 52.5212], 10, 4);
  await h.click("Pause trip");
  // Walking to the station during the pause; the S3 leaves meanwhile.
  await h.at("15:33:00");
  await h.fix(IN_STATION, 180);
  assert.match(h.text(), /Paused/);
  await h.click("Resume");
  await h.fix(IN_STATION, 180);
  const screen = h.text();
  assert.doesNotMatch(screen, /Get off at/);
  assert.match(screen, /Train in 5 min/);
});

test("paused, nothing changes; Resume on the line between stations means on a train, by the timetable", async (t) => {
  const h = setup(t, "15:20:00");
  await h.fix([13.4, 52.5212], 10, 4);
  await h.click("Pause trip");
  await h.at("15:27:30");
  await h.fix(IN_STATION, 15, 0);
  await h.at("15:32:00");
  await h.fix(BETWEEN, 15, 12);
  await h.click("Resume");
  await h.fix(BETWEEN, 15, 12);
  const screen = h.text();
  assert.match(screen, /Get off at S Karlshorst/);
  assert.doesNotMatch(screen, /You missed|Train in/);
  // Stopped there a while (a signal): still on the train.
  await h.at("15:40:00");
  await h.fix(BETWEEN, 15, 0);
  assert.match(h.text(), /Get off at S Karlshorst/);
});


test("trip screen: a delayed station fix keeps its capture time when deciding a miss", async (t) => {
  const h = setup(t, "15:20:00");
  await h.fix([13.4, 52.5212], 10, 4);
  await h.at("15:27:40");
  await h.fix(IN_STATION, 180);
  await h.at("15:31:05");
  await h.fix(IN_STATION, 180, 0, clock("15:28:40"));
  assert.doesNotMatch(h.text(), /Waiting for the next train|Train in/);
  assert.match(h.text(), /Get off at S Karlshorst/);
  await h.fix(IN_STATION, 180);
  assert.match(h.text(), /You missed/);
});

test("a fix's capture time: milliseconds as the spec says, WebKit's microseconds, seconds; nothing implausible", () => {
  const now = clock("15:31:05");
  const taken = clock("15:30:50");
  assert.equal(fixTimeMs(taken, now), taken);
  assert.equal(fixTimeMs(taken * 1000, now), taken, "WebKit: microseconds");
  assert.equal(fixTimeMs(taken / 1000, now), taken, "seconds");
  assert.equal(fixTimeMs(undefined, now), now);
  assert.equal(fixTimeMs(Number.NaN, now), now);
  // Another clock (a week off), or ahead of the page's: the time it arrived.
  assert.equal(fixTimeMs(taken - 7 * 86_400_000, now), now);
  assert.equal(fixTimeMs(now + 5_000, now), now);
});
