// BUG-062 (owner, 2026-12-04; back on 2026-12-29): a tram for one stop after the S-Bahn offered as
// Least cycling, though riding there is as fast. Transitous lists no stop between boarding and
// getting off; our server turned that empty list into "no stops known", and the short-hop rule
// skips a train whose stops it doesn't know. Recorded: S Westend to 1.3 km north of
// S Prenzlauer Allee, a weekday at 08:30 (2027-01-06), where Least cycling took the M2 for one stop.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardName, legName, replay, shortStreetLegs } from "./replay";

const NAME = "tram-hop-one-stop-prenzlauer-allee";

test("BUG-062: a one-stop ride keeps its empty list of stops", async () => {
  const { res } = await replay(NAME);
  const trams = [...res.itineraries, ...(res.leastCycling ?? [])].flatMap((it) => it.legs).filter((l) => l.lineName === "M2");
  assert.ok(trams.length > 0, "the recorded answer has the M2");
  for (const tram of trams) assert.deepEqual(tram.stops, [], legName(tram));
});

test("BUG-062: no card rides a tram for one stop that riding does as fast", async () => {
  const { cards } = await replay(NAME);
  assert.ok(cards.length > 0);
  for (const card of cards) assert.deepEqual(shortStreetLegs(card).map(legName), [], cardName(card));
});
