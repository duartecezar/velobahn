// BUG-062 (owner, 2026-12-04; back on 2026-12-29): a tram for one stop from S Schöneweide offered
// as Least cycling, though riding there is as fast. Transitous lists no stop between boarding and
// getting off; our server turned that empty list into "no stops known", and the short-hop rule
// skips a train whose stops it doesn't know. Recorded: S Treptower Park to the Kaisersteg, and
// U Rudow to S Schöneweide, both on a weekday (2027-01-06).
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardName, legName, replay, shortStreetLegs } from "./replay";

test("BUG-062: a one-stop ride keeps its empty list of stops", async () => {
  const { res } = await replay("tram-hop-one-stop-schoeneweide");
  const trams = [...res.itineraries, ...(res.leastCycling ?? [])].flatMap((it) => it.legs).filter((l) => l.transitMode === "TRAM");
  assert.ok(trams.length > 0, "the recorded answer has the tram");
  for (const tram of trams) assert.deepEqual(tram.stops, [], legName(tram));
});

for (const name of ["tram-hop-one-stop-schoeneweide", "rudow-to-schoeneweide"]) {
  test(`BUG-062: no card rides a tram for one stop that riding does as fast (${name})`, async () => {
    const { cards } = await replay(name);
    assert.ok(cards.length > 0);
    for (const card of cards) assert.deepEqual(shortStreetLegs(card).map(legName), [], cardName(card));
  });
}
