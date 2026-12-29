// BUG-082 (owner, 2026-12-29, trip mode): the trip found the rider on the S8 ("S8 · Get off at
// S Schöneweide") but the map kept drawing the planned S9, in the S9's colour. The trip screen
// knew the train taken; the map only had the planned route. Now the map's route carries each
// train taken under its own line, while the trip still follows the route (its stations, the get-off
// by the taken train's arrival, tests/trip-trains.test.ts). Public stations; the times are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary, Leg, OtherTrain } from "../../lib/contract";
import { legColor } from "../../lib/format";
import { lineStyle } from "../../lib/line-colors";
import { trainKey } from "../../lib/train-status";
import { withTrainsTaken } from "../../lib/trip-trains";

const s9: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S9",
  headsign: "Flughafen BER",
  color: "#8c2b3f",
  from: { name: "S Treptower Park (Berlin)", lat: 52.4935, lon: 13.4617 },
  to: { name: "S Schöneweide Bhf (Berlin)", lat: 52.45474, lon: 13.50973 },
  startTime: "2027-01-06T15:02:00Z",
  endTime: "2027-01-06T15:10:00Z",
  durationSec: 480,
  geometry: [[13.4617, 52.4935], [13.50973, 52.45474]],
  realTime: true,
};
const ride = (from: Leg["from"], to: Leg["to"], start: string, end: string): Leg => ({
  mode: "BIKE", from, to, startTime: start, endTime: end, durationSec: 300, geometry: [[from.lon, from.lat], [to.lon, to.lat]], realTime: false,
});
const planned: Itinerary = {
  startTime: "2027-01-06T14:55:00Z",
  endTime: "2027-01-06T15:15:00Z",
  durationSec: 1200,
  transfers: 0,
  legs: [ride({ name: "Start", lat: 52.49, lon: 13.46 }, s9.from, "2027-01-06T14:55:00Z", "2027-01-06T15:00:00Z"), s9, ride(s9.to, { name: "End", lat: 52.456, lon: 13.515 }, "2027-01-06T15:10:00Z", "2027-01-06T15:15:00Z")],
};
const s8: OtherTrain = {
  line: "S8",
  mode: "SUBURBAN",
  headsign: "Zeuthen",
  time: "2027-01-06T15:05:00Z",
  scheduledTime: "2027-01-06T15:05:00Z",
  arrival: "2027-01-06T15:13:00Z",
  cancelled: false,
};

test("BUG-082: the S8 taken for the S9 is drawn as the S8, in the S8's colour", () => {
  const shown = withTrainsTaken(planned, new Map([[trainKey(s9), s8]]));
  const train = shown.legs[1];
  assert.equal(train.lineName, "S8");
  assert.equal(train.headsign, "Zeuthen");
  assert.equal(train.color, undefined, "not the planned S9's colour");
  assert.equal(legColor(train), lineStyle({ lineName: "S8", transitMode: "SUBURBAN" }).bg);
  assert.notEqual(legColor(train), legColor(s9));
  // Between the same stations, and the rest as planned.
  assert.deepEqual(train.geometry, s9.geometry);
  assert.equal(shown.legs[0], planned.legs[0]);
  assert.equal(shown.legs[2], planned.legs[2]);
  // The route the trip follows is untouched.
  assert.equal(planned.legs[1].lineName, "S9");
});

test("BUG-082: no train taken instead: the map draws the route as planned", () => {
  assert.equal(withTrainsTaken(planned, new Map()), planned);
  assert.equal(withTrainsTaken(planned, new Map([["S5@2027-01-06T15:02:00Z", s8]])), planned);
});
