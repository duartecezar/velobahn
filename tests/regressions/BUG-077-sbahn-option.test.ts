// BUG-077 and BUG-076 (owner, 2026-12-29): riding to an S-Bahn station further away and taking
// the S-Bahn from there was never offered; only the U-Bahn from the nearest station, or a tram.
// Transitous keeps the earliest arrivals with the fewest transfers, so that ride lost to a U-Bahn
// arriving sooner and never came back. A third search, S-Bahn and regional trains only, adds the
// earliest of each such route. Recorded: U Krumme Lanke to TU Berlin and to the Humboldt
// University, a weekday at 08:10 (2027-01-06); to TU Berlin every option took the U3.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary } from "../../lib/contract";
import { cardName, replay } from "./replay";

/** Rides to an S-Bahn station and takes the S-Bahn from there, with no U-Bahn. */
const ridesToSbahn = (it: Itinerary) => {
  const trains = it.legs.filter((l) => l.mode === "TRANSIT");
  return it.legs[0].mode === "BIKE" && trains[0]?.transitMode === "SUBURBAN" && !trains.some((l) => l.transitMode === "SUBWAY");
};

test("BUG-077: riding to S Nikolassee and taking the S-Bahn is among the cards (to TU Berlin)", async () => {
  const { cards } = await replay("krumme-lanke-to-tu-berlin");
  assert.ok(cards.some(ridesToSbahn), cards.map(cardName).join(" | "));
});

test("BUG-077: the earliest ride to the S-Bahn is a labelled card, once per train (to the Humboldt University)", async () => {
  const { cards } = await replay("krumme-lanke-to-humboldt-university");
  const found = cards.filter(ridesToSbahn);
  assert.ok(found.some((it) => it.profiles?.length), cards.map(cardName).join(" | "));
  const routes = found.map((it) => it.legs.filter((l) => l.mode === "TRANSIT").map((l) => `${l.lineName}@${l.startTime}`).join());
  assert.equal(new Set(routes).size, routes.length, routes.join(" | "));
});
