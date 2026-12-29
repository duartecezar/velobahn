// BUG-082 (owner, 2026-12-29, trip mode): the trip found the rider on another S-Bahn line than
// the planned one, but the map kept drawing the planned line, in its colour. The trip screen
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

const s5: Leg = {
  mode: "TRANSIT",
  transitMode: "SUBURBAN",
  lineName: "S5",
  headsign: "Strausberg Nord",
  color: "#eb7405",
  from: { name: "S Savignyplatz (Berlin)", lat: 52.5051, lon: 13.3191 },
  to: { name: "S Tiergarten (Berlin)", lat: 52.5139, lon: 13.3361 },
  startTime: "2027-01-06T15:02:00Z",
  endTime: "2027-01-06T15:10:00Z",
  durationSec: 480,
  geometry: [[13.3191, 52.5051], [13.3361, 52.5139]],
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
  legs: [ride({ name: "Start", lat: 52.503, lon: 13.31 }, s5.from, "2027-01-06T14:55:00Z", "2027-01-06T15:00:00Z"), s5, ride(s5.to, { name: "End", lat: 52.516, lon: 13.343 }, "2027-01-06T15:10:00Z", "2027-01-06T15:15:00Z")],
};
const s3: OtherTrain = {
  line: "S3",
  mode: "SUBURBAN",
  headsign: "Erkner",
  time: "2027-01-06T15:05:00Z",
  scheduledTime: "2027-01-06T15:05:00Z",
  arrival: "2027-01-06T15:13:00Z",
  cancelled: false,
};

test("BUG-082: the S3 taken for the S5 is drawn as the S3, in the S3's colour", () => {
  const shown = withTrainsTaken(planned, new Map([[trainKey(s5), s3]]));
  const train = shown.legs[1];
  assert.equal(train.lineName, "S3");
  assert.equal(train.headsign, "Erkner");
  assert.equal(train.color, undefined, "not the planned S5's colour");
  assert.equal(legColor(train), lineStyle({ lineName: "S3", transitMode: "SUBURBAN" }).bg);
  assert.notEqual(legColor(train), legColor(s5));
  // Between the same stations, and the rest as planned.
  assert.deepEqual(train.geometry, s5.geometry);
  assert.equal(shown.legs[0], planned.legs[0]);
  assert.equal(shown.legs[2], planned.legs[2]);
  // The route the trip follows is untouched.
  assert.equal(planned.legs[1].lineName, "S5");
});

test("BUG-082: no train taken instead: the map draws the route as planned", () => {
  assert.equal(withTrainsTaken(planned, new Map()), planned);
  assert.equal(withTrainsTaken(planned, new Map([["S3@2027-01-06T15:02:00Z", s3]])), planned);
});
