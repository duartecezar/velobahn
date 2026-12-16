// Rough ways (owner, 2026-12-04): Transitous' bike routes can take a dirt track the rider shouldn't,
// and we can't change its bike profile. As with cobblestones, the server counts a bike leg's metres
// on them from OpenStreetMap (lib/server/data/rough-ways.json), and the app asks BRouter once for a
// way round. Synthetic tags and coordinates only.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BikeRoute, Itinerary, Leg } from "../lib/contract";
import { ROUGH_ASK_FROM_M, legToAvoid, readBrouter, roundNote, withFewerCobbles } from "../lib/fewer-cobbles";
import type { LonLat } from "../lib/geo";
import { isRough } from "../lib/rough-ways";

test("rough: an unpaved track or path, or a grade 3–5 track, that bikes aren't let on and isn't smooth", () => {
  assert.equal(isRough({ highway: "track", surface: "dirt", tracktype: "grade3" }), true);
  assert.equal(isRough({ highway: "track", tracktype: "grade4" }), true);
  assert.equal(isRough({ highway: "path", surface: "ground" }), true);
  assert.equal(isRough({ highway: "bridleway", surface: "sand" }), true);
  // Bikes let on: not rough, whatever the surface.
  for (const bicycle of ["yes", "designated", "permissive"]) assert.equal(isRough({ highway: "track", surface: "dirt", bicycle }), false);
  // Unpaved but smooth enough to ride.
  for (const smoothness of ["excellent", "good", "intermediate"]) assert.equal(isRough({ highway: "path", surface: "dirt", smoothness }), false);
  assert.equal(isRough({ highway: "path", surface: "dirt", smoothness: "bad" }), true);
  // Fine gravel and compacted ride well; grade 1–2 tracks are firm.
  assert.equal(isRough({ highway: "track", surface: "compacted" }), false);
  assert.equal(isRough({ highway: "path", surface: "fine_gravel" }), false);
  assert.equal(isRough({ highway: "track", tracktype: "grade2" }), false);
  // Paved, a cycleway, a street, or nothing said: not rough.
  assert.equal(isRough({ highway: "track", surface: "asphalt", tracktype: "grade3" }), false);
  assert.equal(isRough({ highway: "cycleway", surface: "dirt" }), false);
  assert.equal(isRough({ highway: "residential", surface: "dirt" }), false);
  assert.equal(isRough({ highway: "path" }), false);
});

const LAT = 52.5;
const at = (dLon: number, dLat: number): LonLat => [13.4 + dLon, LAT + dLat];
const LINE: LonLat[] = [at(0, 0), at(0.005, 0), at(0.005, 0.003)];

test("BRouter's answer: its metres on rough ways too", () => {
  const route = readBrouter({
    features: [
      {
        properties: {
          "track-length": "600",
          messages: [
            ["Longitude", "Latitude", "Elevation", "Distance", "WayTags"],
            ["0", "0", "0", "300", "highway=residential surface=asphalt"],
            ["0", "0", "0", "120", "highway=track surface=dirt tracktype=grade3"],
            ["0", "0", "0", "80", "highway=track surface=dirt bicycle=designated"],
            ["0", "0", "0", "100", "highway=path surface=ground"],
          ],
        },
        geometry: { coordinates: LINE },
      },
    ],
  })!;
  assert.equal(route.roughM, 220);
  assert.equal(route.cobblestonesM, 0);
});

const T = Date.parse("2026-11-19T08:00:00Z");
const iso = (min: number) => new Date(T + min * 60_000).toISOString();
const leg = (mode: Leg["mode"], start: number, end: number, extra: Partial<Leg> = {}): Leg => ({
  mode,
  from: { name: "A", lat: LAT, lon: 13.4 },
  to: { name: "B", lat: LAT + 0.003, lon: 13.405 },
  startTime: iso(start),
  endTime: iso(end),
  durationSec: (end - start) * 60,
  geometry: [at(0, 0), at(0.005, 0.003)],
  realTime: false,
  ...(mode === "TRANSIT" ? { lineName: "S1", transitMode: "SUBURBAN" } : {}),
  ...extra,
});
const itinerary = (legs: Leg[]): Itinerary => ({
  startTime: legs[0].startTime,
  endTime: legs.at(-1)!.endTime,
  durationSec: (Date.parse(legs.at(-1)!.endTime) - Date.parse(legs[0].startTime)) / 1000,
  transfers: 0,
  legs,
});
// 1,550 m at 3.69 m/s: 420 s, 7 min; on paved streets.
const PAVED: BikeRoute = { geometry: LINE, lengthM: 1550, cobblestonesM: 0, roughM: 0, steps: [] };

test("the leg to avoid: one with 50 m of rough ways or more, as one with 300 m of cobblestones", () => {
  assert.equal(ROUGH_ASK_FROM_M, 50);
  const smooth = itinerary([leg("BIKE", 0, 4, { roughM: 40 }), leg("TRANSIT", 5, 15), leg("BIKE", 15, 20)]);
  assert.equal(legToAvoid([smooth]), null);
  const rough = itinerary([leg("BIKE", 0, 4), leg("TRANSIT", 5, 15), leg("BIKE", 15, 21, { roughM: 120 })]);
  assert.deepEqual(legToAvoid([rough]), { index: 0, legIndex: 2 });
  // Still one leg for the whole search: the earliest option's.
  const later = itinerary([leg("BIKE", 0, 4, { cobblestonesM: 900 }), leg("TRANSIT", 5, 16), leg("BIKE", 16, 25)]);
  assert.deepEqual(legToAvoid([later, rough]), { index: 1, legIndex: 2 });
});

test("a way round the rough ways: at most half of them and 50 m fewer, in time, and not onto cobblestones", () => {
  const ride = itinerary([leg("BIKE", 0, 6, { roughM: 120 })]);
  const option = withFewerCobbles(ride, 0, PAVED, T)!;
  assert.deepEqual(option.fewerCobbles, { extraSec: 60, rough: true });
  assert.equal(option.legs[0].roughM, undefined);
  assert.equal(roundNote(option)!, "Avoids dirt tracks · +1 min");
  assert.equal(roundNote({ ...option, fewerCobbles: { extraSec: 0, rough: true } }), "Avoids dirt tracks · same time");
  // Not half, or under 50 m fewer: no option.
  assert.equal(withFewerCobbles(ride, 0, { ...PAVED, roughM: 70 }, T), null);
  assert.equal(withFewerCobbles(itinerary([leg("BIKE", 0, 6, { roughM: 60 })]), 0, { ...PAVED, roughM: 20 }, T), null);
  // Round them onto 300 m more cobblestones: no.
  assert.equal(withFewerCobbles(ride, 0, { ...PAVED, cobblestonesM: 300 }, T), null);
  // A way round the cobblestones keeps its own words, and may not lead onto rough ways.
  const cobbled = itinerary([leg("BIKE", 0, 6, { cobblestonesM: 830 })]);
  const round = withFewerCobbles(cobbled, 0, { ...PAVED, cobblestonesM: 20 }, T)!;
  assert.deepEqual(round.fewerCobbles, { extraSec: 60 });
  assert.equal(roundNote(round), "Fewer cobblestones · +1 min · under 50 m cobblestones");
  assert.equal(withFewerCobbles(cobbled, 0, { ...PAVED, cobblestonesM: 20, roughM: 50 }, T), null);
});
