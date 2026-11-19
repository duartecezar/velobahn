// The departures on a station's card: a real Transitous board (S+U Alexanderplatz, a public
// station, 2026-11-19 22:28, trimmed to the fields read), cancelled trains, bikes allowed or
// not, the platform, when each one leaves, and a call that fails.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { stationDepartures } from "../lib/api-client";
import { leavesIn, STATION_DEPARTURES, stationBoard, toDepartures } from "../lib/departures";

const recorded = JSON.parse(readFileSync(new URL("./data/stoptimes-alexanderplatz.json", import.meta.url), "utf8")) as {
  stopTimes: Record<string, unknown>[];
};

test("the recorded board: every train, in the order it actually leaves, with its line, sign, colour and platform", () => {
  // 30 recorded, the first 24 kept.
  const board = stationBoard(recorded);
  assert.equal(board.length, STATION_DEPARTURES);
  // Sorted by the real departure: the S7 due at 22:25 leaves 7 minutes late, after the 22:30 ones.
  const times = board.map((d) => Date.parse(d.time));
  assert.deepEqual(
    times,
    [...times].sort((a, b) => a - b),
  );
  const late = board.find((d) => d.line === "S7" && d.scheduledTime === "2026-11-19T21:25:00Z")!;
  assert.equal(leavesIn(late, Date.parse("2026-11-19T21:29:00Z")).lateMin, 7);
  assert.ok(board.indexOf(late) > board.findIndex((d) => d.scheduledTime === "2026-11-19T21:30:00Z"));
  // S-Bahn and U-Bahn, with the sign's mode and Transitous' colour; the U-Bahn's platform without "(U8)".
  const u8 = board.find((d) => d.line === "U8")!;
  assert.equal(u8.mode, "SUBWAY");
  assert.equal(u8.track, "2");
  assert.match(u8.color ?? "", /^#[0-9a-f]{6}$/i);
  assert.equal(board.find((d) => d.line === "S7")!.mode, "SUBURBAN");
  assert.equal(board.find((d) => d.line === "S7")!.track, undefined);
  assert.equal(board.find((d) => d.headsign === "S Ahrensfelde Bhf (Berlin)")!.line, "S7");
});

test("a cancelled train stays, marked, even though it no longer picks anyone up", () => {
  const board = stationBoard(recorded);
  const cancelled = board.filter((d) => d.cancelled);
  assert.equal(cancelled.length, 1);
  assert.equal(cancelled[0].line, "S3");
  assert.equal(cancelled[0].headsign, "S Erkner Bhf");
  // A train that doesn't stop for boarding, and isn't cancelled, is not a departure.
  const passing = { ...recorded.stopTimes[1], cancelled: false, tripCancelled: false, pickupDropoffType: "NOT_ALLOWED" };
  assert.equal(toDepartures({ stopTimes: [passing] }).length, 0);
});

test("bikes: allowed, not allowed by the VBB's timetable, or unknown", () => {
  const base = recorded.stopTimes[0];
  const vbb = "de_VBB.gtfs.zip/stop_times.txt:1";
  const [yes, no, unknown, national] = toDepartures({
    stopTimes: [
      { ...base, bikesAllowed: true },
      { ...base, bikesAllowed: false, source: vbb },
      { ...base, bikesAllowed: undefined },
      // Regional trains from the national timetable all come as false, those that take bikes too.
      { ...base, routeShortName: "RE2", mode: "REGIONAL_RAIL", bikesAllowed: false, source: "de_DELFI.gtfs.zip/stop_times.txt:1" },
    ],
  });
  assert.equal(yes.bikesAllowed, true);
  assert.equal(no.bikesAllowed, false);
  assert.equal("bikesAllowed" in unknown, false);
  assert.equal(national.line, "RE2");
  assert.equal("bikesAllowed" in national, false);
  // Every S-Bahn and U-Bahn train in the recording takes bikes.
  assert.ok(stationBoard(recorded).every((d) => d.bikesAllowed === true));
});

test("when it leaves: now, minutes within the hour, else the clock; a long board is cut", () => {
  const d = {
    line: "S1",
    headsign: "x",
    realTime: true,
    cancelled: false,
    scheduledTime: "2026-11-19T10:00:00Z",
    time: "2026-11-19T10:03:00Z",
  };
  const at = (iso: string) => leavesIn(d, Date.parse(iso));
  assert.deepEqual(at("2026-11-19T10:03:20Z"), { minutes: 0, lateMin: 3 });
  assert.deepEqual(at("2026-11-19T09:59:00Z"), { minutes: 4, lateMin: 3 });
  assert.deepEqual(at("2026-11-19T09:00:00Z"), { minutes: null, lateMin: 3 });
  assert.equal(recorded.stopTimes.length, 30);
  assert.equal(stationBoard(recorded).length, STATION_DEPARTURES);
  assert.deepEqual(stationBoard({ nothing: true }), []);
  assert.deepEqual(stationBoard(null), []);
});

test("a failed call, or the day's limit, gives null: the card says the departures are unavailable", async (t) => {
  const answers: (() => Promise<Response>)[] = [
    async () =>
      new Response(JSON.stringify({ error: { code: "rate_limited", message: "Daily upstream request limit reached" } }), { status: 429 }),
    async () => new Response("gateway", { status: 502 }),
    async () => {
      throw new TypeError("offline");
    },
    async () => new Response(JSON.stringify({ departures: "nonsense" }), { status: 200 }),
  ];
  const asked: string[] = [];
  let next = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    asked.push(url);
    return answers[next++]();
  });
  for (let i = 0; i < answers.length; i++) assert.equal(await stationDepartures({ lat: 52.5, lon: 13 }), null);
  // Asked by the station's point, through our own server.
  assert.match(asked[0], /^\/api\/departures\?time=.+&at=52\.500000%2C13\.000000$/);
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ departures: stationBoard(recorded) }), { status: 200 }));
  assert.equal((await stationDepartures({ lat: 52.5, lon: 13 }))?.length, STATION_DEPARTURES);
});
