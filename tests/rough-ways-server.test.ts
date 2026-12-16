import "./server-loader.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { idsFromGaps } from "../lib/cobblestones";

const { plan } = await import("../lib/server/transitous");
const data = JSON.parse(readFileSync(new URL("../lib/server/data/rough-ways.json", import.meta.url), "utf8"));
const startTime = "2026-11-24T10:00:00Z";
const endTime = "2026-11-24T10:10:00Z";

test("the server counts a bike leg's metres on rough ways from the ways its steps follow, as it does cobblestones", async (t) => {
  // Any rough way of the data file, and a way that is in neither file.
  const rough = idsFromGaps(data.gaps)[0];
  t.mock.method(console, "info", () => {});
  t.mock.method(Date, "now", () => Date.parse(startTime));
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      direct: [
        {
          startTime, endTime, duration: 600, transfers: 0,
          legs: [{
            mode: "BIKE", startTime, endTime, duration: 600, realTime: false, distance: 2000,
            from: { name: "Start", lat: 52.4, lon: 13.2 },
            to: { name: "End", lat: 52.41, lon: 13.21 },
            legGeometry: { points: "", precision: 5 },
            steps: [
              { relativeDirection: "DEPART", streetName: "", distance: 1880, osmWay: 1, lat: 52.4, lon: 13.2, fromLevel: 0, toLevel: 0 },
              { relativeDirection: "CONTINUE", streetName: "", distance: 120, osmWay: rough, lat: 52.405, lon: 13.205, fromLevel: 0, toLevel: 0 },
            ],
          }],
        },
      ],
    }),
  );
  const res = await plan({ from: { lat: 52.4, lon: 13.2 }, to: { lat: 52.41, lon: 13.21 }, time: startTime, bikeOnly: true });
  assert.equal(res.itineraries[0].legs[0].roughM, 120);
});
