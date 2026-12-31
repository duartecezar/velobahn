// The platform a train leaves from: read from Transitous and the BVG, written as "Platform 2"
// or "Platform 3 (was 1)" when the train was moved, and nothing at all when it isn't known.
// Made-up legs and answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { trainStatus } from "../lib/api-client";
import type { Leg } from "../lib/contract";
import { toDepartures } from "../lib/departures";
import { boardingPlatform, cleanTrack, legPlatform, platformOf, platformText, withBoardingPlatform } from "../lib/platform";
import { checkOf } from "../lib/train-status";

const train = (transitMode: string, from: Partial<Leg["from"]> = {}, to: Partial<Leg["to"]> = {}): Leg => ({
  mode: "TRANSIT",
  transitMode,
  lineName: transitMode === "SUBWAY" ? "U6" : transitMode === "TRAM" ? "M4" : "S46",
  headsign: "Somewhere",
  from: { name: "Here", lat: 52.5, lon: 13, ...from },
  to: { name: "There", lat: 52.5, lon: 13.1, ...to },
  startTime: "2026-11-20T08:00:00Z",
  endTime: "2026-11-20T08:10:00Z",
  durationSec: 600,
  geometry: [],
  realTime: true,
});

test("the platform's text: known, moved, and the line left off a U-Bahn platform", () => {
  assert.deepEqual(platformOf("2"), { track: "2" });
  assert.equal(platformText(platformOf("2")!), "Platform 2");
  assert.equal(platformText(platformOf("3", "1")!), "Platform 3 (was 1)");
  assert.equal(platformText(platformOf("2", "2")!), "Platform 2");
  assert.equal(platformText(platformOf("2 (U6)", "2 (U6)")!), "Platform 2");
  assert.equal(platformText(platformOf("16")!, "Pl."), "Pl. 16");
  // Only the timetable's: that one.
  assert.deepEqual(platformOf(undefined, "4"), { track: "4" });
  assert.equal(cleanTrack(" 2 (U8) "), "2");
});

test("unknown is nothing: no platform, an empty one, or a tram or bus stop's position", () => {
  assert.equal(platformOf(undefined), null);
  assert.equal(platformOf(""), null);
  assert.equal(platformOf(null, null), null);
  assert.equal(legPlatform(train("SUBURBAN")), null);
  assert.equal(legPlatform(train("TRAM", { track: "Pos. 2" })), null);
  assert.equal(legPlatform(train("BUS", { track: "1" })), null);
  assert.equal(legPlatform({ ...train("SUBURBAN", { track: "2" }), mode: "BIKE" }), null);
});

test("a train leg's platforms: where it leaves from and where the rider gets off", () => {
  const s46 = train("SUBURBAN", { track: "3", scheduledTrack: "1" }, { track: "12" });
  assert.equal(platformText(legPlatform(s46)!), "Platform 3 (was 1)");
  assert.equal(platformText(legPlatform(s46, "to")!), "Platform 12");
  assert.equal(platformText(legPlatform(train("SUBWAY", { track: "2" }))!), "Platform 2");
  assert.equal(platformText(legPlatform(train("REGIONAL_RAIL", { track: "5" }))!), "Platform 5");
});

test("the BVG's platform comes first when its board was asked; else Transitous'", () => {
  const known = train("SUBURBAN", { track: "1" });
  assert.equal(platformText(boardingPlatform(known, { platform: "2" })!), "Platform 2");
  assert.equal(platformText(boardingPlatform(known, { platform: "4", plannedPlatform: "2" })!), "Platform 4 (was 2)");
  assert.equal(platformText(boardingPlatform(known, {})!), "Platform 1");
  assert.equal(platformText(boardingPlatform(known)!), "Platform 1");
  // Where Transitous has none (most S-Bahn platforms at Gesundbrunnen): the BVG's, or nothing.
  assert.equal(platformText(boardingPlatform(train("SUBURBAN"), { platform: "3" })!), "Platform 3");
  assert.equal(boardingPlatform(train("SUBURBAN"), { status: "running" } as { platform?: string }), null);
  assert.equal(boardingPlatform(train("TRAM"), { platform: "2" }), null);
});

test("Start writes the BVG's platform into the leg, and nothing else changes", () => {
  const leg = train("SUBURBAN", { track: "1", scheduledTrack: "2" });
  const boarded = withBoardingPlatform(leg, { platform: "3" });
  assert.equal(boarded.from.track, "3");
  assert.equal("scheduledTrack" in boarded.from, false);
  assert.equal(boarded.to, leg.to);
  assert.equal(withBoardingPlatform(leg, { platform: "4", plannedPlatform: "3" }).from.scheduledTrack, "3");
  assert.equal(withBoardingPlatform(leg, {}), leg);
  assert.equal(withBoardingPlatform(train("TRAM"), { platform: "2" }).from.track, undefined);
});

test("the BVG's board: status and platform of our train, moved or not", () => {
  assert.deepEqual(checkOf(null), { status: "unknown" });
  assert.deepEqual(checkOf({ platform: "2", plannedPlatform: "2" }), { status: "running", platform: "2" });
  assert.deepEqual(checkOf({ platform: "3", plannedPlatform: "1" }), { status: "running", platform: "3", plannedPlatform: "1" });
  assert.deepEqual(checkOf({ cancelled: true, platform: null, plannedPlatform: "1" }), { status: "cancelled", platform: "1" });
  assert.deepEqual(checkOf({ platform: "2 (U5)" }), { status: "running", platform: "2" });
});

test("departures: the platform now, and the timetable's when it was moved", () => {
  const stopTime = (place: Record<string, unknown>) => ({
    routeShortName: "S1",
    headsign: "Somewhere",
    realTime: true,
    place: { departure: "2026-11-20T08:00:00Z", scheduledDeparture: "2026-11-20T08:00:00Z", ...place },
  });
  const [moved, same, none] = toDepartures({
    stopTimes: [stopTime({ track: "3", scheduledTrack: "1" }), stopTime({ track: "2 (U8)", scheduledTrack: "2 (U8)" }), stopTime({})],
  });
  assert.equal(moved.track, "3");
  assert.equal(moved.scheduledTrack, "1");
  assert.equal(same.track, "2");
  assert.equal("scheduledTrack" in same, false);
  assert.equal("track" in none, false);
});

test("the client's check: the platform kept when sensible, and unknown on any trouble", async (t) => {
  const answers = [
    { status: "running", platform: "2", plannedPlatform: "1" },
    { status: "running", platform: "a very long platform name" },
    { status: "maybe" },
  ];
  let next = 0;
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(answers[next++]), { status: 200 }));
  const s46 = train("SUBURBAN");
  assert.deepEqual(await trainStatus(s46), { status: "running", platform: "2", plannedPlatform: "1" });
  assert.deepEqual(await trainStatus(s46), { status: "running" });
  assert.deepEqual(await trainStatus(s46), { status: "unknown" });
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("offline");
  });
  assert.deepEqual(await trainStatus(s46), { status: "unknown" });
});

test("the phone keeps the server's replacement bus only as true, and nothing else from it (v0.7.1)", async (t) => {
  const answers = [{ status: "unknown", replacementBus: true }, { status: "unknown", replacementBus: "yes" }, { status: "running", platform: "2", replacementBus: 1 }];
  let next = 0;
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(answers[next++]), { status: 200 }));
  const s42 = { ...train("SUBURBAN"), lineName: "S42" };
  assert.deepEqual(await trainStatus(s42), { status: "unknown", replacementBus: true });
  assert.deepEqual(await trainStatus(s42), { status: "unknown" });
  assert.deepEqual(await trainStatus(s42), { status: "running", platform: "2" });
});
