// BUG-078 (owner, 2026-12-29; first as BUG-070 on 2026-12-16): an S-Bahn, a push of 2 min and a
// tram for 2 stops, offered as Least cycling, arriving later than riding that piece. The rule
// compared only the tram's own length with its own time, and started the clock after the push.
// Now a tram or bus of 3 stops or fewer stays only when it arrives at least 5 minutes before
// riding there from where the rider reached its stop. Recorded: S Westend to the Bürgerpark Pankow,
// a weekday at 08:30 (2027-01-06), where Least cycling took the S2 and then the M1 for 3 stops.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cardName, legName, replay, shortStreetLegs } from "./replay";

test("BUG-078: no tram of 3 stops or fewer after the S-Bahn when riding there is about as fast", async () => {
  const { cards } = await replay("tram-hop-three-stops-pankow");
  assert.ok(cards.length > 0);
  for (const card of cards) assert.deepEqual(shortStreetLegs(card).map(legName), [], cardName(card));
  // Least cycling is still offered, with a tram long enough to be worth it.
  assert.ok(cards.some((it) => it.profiles?.includes("least")), cards.map(cardName).join(" | "));
});
