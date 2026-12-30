// BUG-081 (owner, 2026-12-29): a card without a label first, Least cycling second, Fastest third;
// and "Fastest · Most cycling" on one card while another route could carry Most cycling. v0.5.10
// put the trains by cycling, least first. Now (roadmap decision, 2026-12-29): Fastest, then Least
// cycling, then Most cycling, each on a route of its own, then the others, a ride all the way
// without a label last. Recorded between public places on a weekday (2027-01-06): U Krumme Lanke
// to TU Berlin, where Fastest was the third card, and to the Humboldt University, where Fastest
// was the fourth and Most cycling the seventh.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Itinerary } from "../../lib/contract";
import { sameRoute } from "../../lib/profiles";
import { cardName, replay } from "./replay";

const labelled = (cards: Itinerary[]) => cards.filter((it) => it.profiles?.length);

for (const name of ["krumme-lanke-to-tu-berlin", "krumme-lanke-to-humboldt-university", "tram-hop-one-stop-prenzlauer-allee", "tram-hop-three-stops-pankow"]) {
  test(`BUG-081: Fastest first, then Least, then Most, each on its own route (${name})`, async () => {
    const { cards } = await replay(name);
    assert.ok(cards[0].profiles?.includes("fastest"), `first: ${cardName(cards[0])}`);
    // Each card by its first label: Fastest (with a second label only when no other route can carry it), Least, Most.
    const rank = labelled(cards).map((it) => ["fastest", "least", "most"].indexOf(it.profiles![0]));
    assert.deepEqual(rank, [...rank].sort((x, y) => x - y), labelled(cards).map((it) => it.profiles!.join("+")).join(", "));
    // The labelled cards come before every other card.
    const lastLabel = cards.findLastIndex((it) => it.profiles?.length);
    assert.equal(lastLabel, labelled(cards).length - 1);
    // No two labelled cards are the same lines from the same stops.
    const tops = labelled(cards);
    for (const [i, a] of tops.entries()) for (const b of tops.slice(i + 1)) assert.ok(!sameRoute(a, b), `${cardName(a)} / ${cardName(b)}`);
  });
}

test("BUG-081: Most cycling on its own card when another route rides more than Least cycling", async () => {
  const { cards } = await replay("krumme-lanke-to-humboldt-university");
  assert.deepEqual(labelled(cards).map((it) => it.profiles), [["fastest"], ["least"], ["most"]]);
});
